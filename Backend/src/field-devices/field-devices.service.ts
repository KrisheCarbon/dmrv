import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  canAccessMobileApp,
  canRecoverFieldDevices,
} from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';
import type { AuthenticatedUser } from '../auth/auth.types';

const ACTIVE_WITHIN_MS = 15 * 60 * 1000;
const MAX_DUMP_ITEMS = 80;

export type FieldDeviceHeartbeat = {
  device_id?: string;
  app_version?: string;
  runtime_version?: string;
  pending_count?: number;
  unsynced_count?: number;
};

export type FieldDeviceDumpItem = {
  entity_type: string;
  local_id: string;
  payload: Record<string, unknown>;
};

export type FieldDeviceDumpBody = {
  device_id?: string;
  dump_id?: string;
  items?: FieldDeviceDumpItem[];
  finished?: boolean;
  error?: string;
};

type DeviceRow = {
  id: string;
  device_id: string;
  operator_id: string;
  full_name: string | null;
  phone: string | null;
  role: string | null;
  app_version: string | null;
  runtime_version: string | null;
  pending_count: number;
  unsynced_count: number;
  last_seen_at: string;
  pull_requested_at: string | null;
  pull_requested_by: string | null;
  last_dump_id: string | null;
  last_dump_at: string | null;
  last_dump_status: string | null;
  last_dump_error: string | null;
};

@Injectable()
export class FieldDevicesService {
  constructor(@Inject(DATABASE_CLIENT) private readonly db: DatabaseClient) {}

  async heartbeat(user: AuthenticatedUser, body: FieldDeviceHeartbeat) {
    this.assertPhone(user);
    const deviceId = this.requireDeviceId(body.device_id);
    const profile = await this.operatorProfile(user.id);
    const now = new Date().toISOString();
    const existing = await this.deviceByHardwareId(deviceId);

    const row = {
      device_id: deviceId,
      operator_id: user.id,
      full_name: profile.full_name,
      phone: profile.phone,
      role: user.role,
      app_version: this.clip(body.app_version, 40),
      runtime_version: this.clip(body.runtime_version, 40),
      pending_count: this.count(body.pending_count),
      unsynced_count: this.count(body.unsynced_count),
      last_seen_at: now,
      updated_at: now,
    };

    if (existing) {
      const { error } = await this.db.from('field_devices').update(row).eq('id', existing.id);
      if (error) throw new BadRequestException(error.message);
    } else {
      const { error } = await this.db.from('field_devices').insert({
        ...row,
        created_at: now,
      });
      if (error) throw new BadRequestException(error.message);
    }

    const device = existing ?? (await this.deviceByHardwareId(deviceId));
    if (!device) throw new BadRequestException('Could not save this phone check-in.');

    const openDump = await this.openDumpForDevice(device.id);
    return {
      pull_requested: Boolean(device.pull_requested_at) || Boolean(openDump),
      dump_id: openDump?.id ?? null,
    };
  }

  async uploadDump(user: AuthenticatedUser, body: FieldDeviceDumpBody) {
    this.assertPhone(user);
    const deviceId = this.requireDeviceId(body.device_id);
    const device = await this.deviceByHardwareId(deviceId);
    if (!device || device.operator_id !== user.id) {
      throw new BadRequestException('Check in this phone before uploading its offline copy.');
    }

    const dump = await this.resolveDump(device, user, body.dump_id);
    const items = this.cleanItems(body.items ?? []);
    const now = new Date().toISOString();

    if (items.length > 0) {
      const rows = items.map((item) => ({
        device_id: deviceId,
        operator_id: user.id,
        dump_id: dump.id,
        entity_type: item.entity_type,
        local_id: item.local_id,
        payload: item.payload,
        captured_at: now,
        updated_at: now,
      }));
      const { error } = await this.db.from('field_device_records').upsert(rows, {
        onConflict: 'device_id,entity_type,local_id',
      });
      if (error) throw new BadRequestException(error.message);
    }

    const nextCount = (dump.item_count ?? 0) + items.length;
    const finished = body.finished === true;
    const failed = Boolean(body.error?.trim());
    const status = failed ? 'failed' : finished ? 'received' : 'uploading';

    const { error: dumpError } = await this.db
      .from('field_device_dumps')
      .update({
        status,
        item_count: nextCount,
        error_message: failed ? body.error!.trim().slice(0, 500) : null,
        completed_at: finished || failed ? now : null,
      })
      .eq('id', dump.id);
    if (dumpError) throw new BadRequestException(dumpError.message);

    const { error: deviceError } = await this.db
      .from('field_devices')
      .update({
        last_dump_id: dump.id,
        last_dump_at: finished || failed ? now : device.last_dump_at,
        last_dump_status: status,
        last_dump_error: failed ? body.error!.trim().slice(0, 500) : null,
        pull_requested_at: finished || failed ? null : device.pull_requested_at,
        pull_requested_by: finished || failed ? null : device.pull_requested_by,
        last_seen_at: now,
        updated_at: now,
      })
      .eq('id', device.id);
    if (deviceError) throw new BadRequestException(deviceError.message);

    return { dump_id: dump.id, saved: items.length, status };
  }

  async list(user: AuthenticatedUser) {
    this.assertOffice(user);
    const { data, error } = await this.db
      .from('field_devices')
      .select(
        'id, device_id, operator_id, full_name, phone, role, app_version, runtime_version, pending_count, unsynced_count, last_seen_at, pull_requested_at, last_dump_id, last_dump_at, last_dump_status, last_dump_error',
      )
      .order('last_seen_at', { ascending: false })
      .limit(500);
    if (error) throw new BadRequestException(error.message);

    const devices = ((data ?? []) as DeviceRow[]).map((row) => this.toOfficeDevice(row));
    const active = devices.filter((row) => row.active).length;
    const withOffline = devices.filter((row) => row.unsynced_count > 0).length;
    return {
      active_count: active,
      offline_data_count: withOffline,
      device_count: devices.length,
      devices,
    };
  }

  async detail(user: AuthenticatedUser, id: string) {
    this.assertOffice(user);
    const device = await this.deviceById(id);
    const { data, error } = await this.db
      .from('field_device_records')
      .select('id, entity_type, local_id, payload, captured_at, updated_at, dump_id')
      .eq('device_id', device.device_id)
      .order('updated_at', { ascending: false })
      .limit(2000);
    if (error) throw new BadRequestException(error.message);
    return {
      device: this.toOfficeDevice(device),
      records: data ?? [],
    };
  }

  async requestPull(user: AuthenticatedUser, id: string) {
    this.assertOffice(user);
    const device = await this.deviceById(id);
    const now = new Date().toISOString();
    const { data, error } = await this.db
      .from('field_device_dumps')
      .insert({
        device_row_id: device.id,
        device_id: device.device_id,
        operator_id: device.operator_id,
        requested_by: user.id,
        status: 'requested',
        item_count: 0,
        created_at: now,
      })
      .select('id')
      .single();
    if (error) throw new BadRequestException(error.message);

    const { error: deviceError } = await this.db
      .from('field_devices')
      .update({
        pull_requested_at: now,
        pull_requested_by: user.id,
        last_dump_id: data.id,
        last_dump_status: 'requested',
        last_dump_error: null,
        updated_at: now,
      })
      .eq('id', device.id);
    if (deviceError) throw new BadRequestException(deviceError.message);

    return { dump_id: data.id, status: 'requested' };
  }

  private async resolveDump(
    device: DeviceRow,
    user: AuthenticatedUser,
    dumpId?: string,
  ) {
    if (dumpId) {
      const { data, error } = await this.db
        .from('field_device_dumps')
        .select('id, item_count, status, device_row_id')
        .eq('id', dumpId)
        .maybeSingle();
      if (error) throw new BadRequestException(error.message);
      if (!data || data.device_row_id !== device.id) {
        throw new NotFoundException('That recovery request was not found.');
      }
      return data as { id: string; item_count: number; status: string };
    }

    const open = await this.openDumpForDevice(device.id);
    if (open) return open;

    const now = new Date().toISOString();
    const { data, error } = await this.db
      .from('field_device_dumps')
      .insert({
        device_row_id: device.id,
        device_id: device.device_id,
        operator_id: user.id,
        status: 'uploading',
        item_count: 0,
        created_at: now,
      })
      .select('id, item_count, status')
      .single();
    if (error) throw new BadRequestException(error.message);
    return data as { id: string; item_count: number; status: string };
  }

  private async openDumpForDevice(deviceRowId: string) {
    const { data, error } = await this.db
      .from('field_device_dumps')
      .select('id, item_count, status')
      .eq('device_row_id', deviceRowId)
      .in('status', ['requested', 'uploading'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    return (data as { id: string; item_count: number; status: string } | null) ?? null;
  }

  private async deviceByHardwareId(deviceId: string) {
    const { data, error } = await this.db
      .from('field_devices')
      .select('*')
      .eq('device_id', deviceId)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    return (data as DeviceRow | null) ?? null;
  }

  private async deviceById(id: string) {
    const { data, error } = await this.db
      .from('field_devices')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new BadRequestException(error.message);
    if (!data) throw new NotFoundException('That phone was not found.');
    return data as DeviceRow;
  }

  private async operatorProfile(userId: string) {
    const { data } = await this.db
      .from('users')
      .select('full_name, phone')
      .eq('id', userId)
      .maybeSingle();
    return {
      full_name: (data?.full_name as string | null) ?? null,
      phone: (data?.phone as string | null) ?? null,
    };
  }

  private toOfficeDevice(row: DeviceRow) {
    const lastSeen = Date.parse(row.last_seen_at);
    return {
      ...row,
      active: Number.isFinite(lastSeen) && Date.now() - lastSeen <= ACTIVE_WITHIN_MS,
    };
  }

  private cleanItems(items: FieldDeviceDumpItem[]) {
    if (!Array.isArray(items)) {
      throw new BadRequestException('Send the offline rows as a list.');
    }
    return items
      .filter(
        (item) =>
          item &&
          typeof item.entity_type === 'string' &&
          item.entity_type.trim() &&
          typeof item.local_id === 'string' &&
          item.local_id.trim() &&
          item.payload &&
          typeof item.payload === 'object',
      )
      .slice(0, MAX_DUMP_ITEMS)
      .map((item) => ({
        entity_type: item.entity_type.trim().slice(0, 80),
        local_id: item.local_id.trim().slice(0, 120),
        payload: item.payload,
      }));
  }

  private requireDeviceId(value?: string) {
    const deviceId = value?.trim() ?? '';
    if (!deviceId || deviceId.length > 80) {
      throw new BadRequestException('Send this phone id.');
    }
    return deviceId;
  }

  private clip(value: string | undefined, max: number) {
    const text = value?.trim() ?? '';
    return text ? text.slice(0, max) : null;
  }

  private count(value: number | undefined) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.min(Math.round(n), 100000);
  }

  private assertPhone(user: AuthenticatedUser) {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to check in a field phone.');
    }
  }

  private assertOffice(user: AuthenticatedUser) {
    if (!canRecoverFieldDevices(user.role)) {
      throw new ForbiddenException('Not allowed to recover field phone data.');
    }
  }
}
