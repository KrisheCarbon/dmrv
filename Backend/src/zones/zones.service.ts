import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import {
  canManageZones,
  canViewNetwork,
  isDmrvViewer,
  withoutPeopleForDmrvViewer,
} from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';
import type { AuthenticatedUser } from '../auth/auth.types';

export type ZoneClass = 'artisan_pro' | 'csink' | 'not_registered';
export type ZoneStatus = 'active' | 'inactive';

export interface LocationPayload {
  lat: number;
  lng: number;
  place_name?: string | null;
  address?: string | null;
  source?: string;
}

/** A zone stands on its own. It records the zone head and documents only. */
export interface CreateZonePayload {
  registry_zone_id?: string | null;
  name: string;
  zone_class?: ZoneClass;
  status?: ZoneStatus;
  zone_location: LocationPayload;
  contact_name?: string | null;
  email?: string | null;
  mobile_number?: string | null;
  contract_url?: string | null;
  training_cert_url?: string | null;
  other_document_url?: string | null;
  other_document_urls?: string[] | null;
}

export type UpdateZonePayload = Partial<CreateZonePayload>;

@Injectable()
export class ZonesService {
  constructor(
    @Inject(DATABASE_CLIENT) private readonly db: DatabaseClient,
  ) {}

  private assertCanManage(user: AuthenticatedUser): void {
    if (!canManageZones(user.role)) {
      throw new ForbiddenException('Not allowed to manage zones');
    }
  }

  private generateZoneCode(): string {
    return `BP-${Date.now().toString(36).toUpperCase()}`;
  }

  private assertCanView(user: AuthenticatedUser): void {
    if (!canViewNetwork(user.role)) {
      throw new ForbiddenException('Not allowed to view this record');
    }
  }

  private forViewer<T>(user: AuthenticatedUser, value: T): T {
    return isDmrvViewer(user.role) ? withoutPeopleForDmrvViewer(value) : value;
  }

  async findAll(user: AuthenticatedUser) {
    this.assertCanView(user);

    const { data, error } = await this.db
      .from('zones')
      .select(
        'id, zone_code, registry_zone_id, name, zone_class, status, contact_name, email, mobile_number',
      )
      .order('created_at', { ascending: false });

    if (error) throw new BadRequestException(error.message);
    return this.forViewer(user, data ?? []);
  }

  async findById(user: AuthenticatedUser, id: string) {
    this.assertCanView(user);

    const { data, error } = await this.db
      .from('zones')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (error) throw new BadRequestException(error.message);
    if (!data) throw new NotFoundException('Zone not found');
    return this.forViewer(user, data);
  }

  async create(user: AuthenticatedUser, payload: CreateZonePayload) {
    this.assertCanManage(user);
    const name = payload.name?.trim();
    if (!name) throw new BadRequestException('Zone name is required.');

    const { data, error } = await this.db
      .from('zones')
      .insert({
        zone_code: this.generateZoneCode(),
        registry_zone_id: payload.registry_zone_id?.trim() || null,
        name,
        zone_class: payload.zone_class ?? 'artisan_pro',
        status: payload.status ?? 'active',
        zone_location: payload.zone_location,
        contact_name: payload.contact_name?.trim() || null,
        email: payload.email?.trim() || null,
        mobile_number: payload.mobile_number?.trim() || null,
        contract_url: payload.contract_url ?? null,
        training_cert_url: payload.training_cert_url ?? null,
        other_document_url: payload.other_document_url ?? null,
        other_document_urls: payload.other_document_urls ?? [],
      })
      .select('id')
      .single();

    if (error) throw new BadRequestException(error.message);
    return this.findById(user, data.id as string);
  }

  async update(
    user: AuthenticatedUser,
    id: string,
    payload: UpdateZonePayload,
  ) {
    this.assertCanManage(user);
    await this.findById(user, id);

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };

    for (const key of ['registry_zone_id', 'contact_name', 'email', 'mobile_number'] as const) {
      if (payload[key] !== undefined) updates[key] = payload[key]?.trim() || null;
    }
    if (payload.name !== undefined) {
      const name = payload.name?.trim();
      if (!name) throw new BadRequestException('Zone name is required.');
      updates.name = name;
    }
    for (const key of [
      'zone_class',
      'status',
      'zone_location',
      'contract_url',
      'training_cert_url',
      'other_document_url',
      'other_document_urls',
    ] as const) {
      if (payload[key] !== undefined) updates[key] = payload[key];
    }

    const { error } = await this.db.from('zones').update(updates).eq('id', id);
    if (error) throw new BadRequestException(error.message);
    return this.findById(user, id);
  }

  async remove(user: AuthenticatedUser, id: string): Promise<void> {
    this.assertCanManage(user);

    const { error } = await this.db.from('zones').delete().eq('id', id);
    if (error) throw new BadRequestException(error.message);
  }
}
