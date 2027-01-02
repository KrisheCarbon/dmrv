import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import type { DatabaseClient, FieldPhotoMetadata } from '@krishecarbon/shared';
import {
  canAccessMobileApp,
  canAccessWebPortal,
  escapeIlikeExact,
  normalizeBagQrCode,
} from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';
import type { AuthenticatedUser } from '../auth/auth.types';

export interface OnSiteStorePayload {
  kontikki_id: string;
  pyrolysis_batch_id?: string | null;
  batch_label?: string | null;
  photo_url: string;
  photo_metadata?: FieldPhotoMetadata | null;
  stored_at: string;
}

export interface BagTransportPayload {
  destination: string;
  departed_at: string;
  photo_url?: string | null;
  photo_metadata?: FieldPhotoMetadata | null;
  bag_qr_codes: string[];
}

@Injectable()
export class KilnCustodyService {
  constructor(@Inject(DATABASE_CLIENT) private readonly db: DatabaseClient) {}

  private assertAccess(user: AuthenticatedUser) {
    if (!canAccessMobileApp(user.role) && !canAccessWebPortal(user.role)) {
      throw new BadRequestException('Not allowed.');
    }
  }

  async listStores(user: AuthenticatedUser) {
    this.assertAccess(user);
    const { data, error } = await this.db
      .from('on_site_stores')
      .select('*')
      .order('stored_at', { ascending: false });
    if (error) throw new BadRequestException(error.message);
    return data ?? [];
  }

  async createStore(user: AuthenticatedUser, payload: OnSiteStorePayload) {
    this.assertAccess(user);
    if (!payload.kontikki_id || !payload.photo_url?.trim() || !payload.stored_at) {
      throw new BadRequestException('Photograph the pile and choose the mobile kiln.');
    }
    const { data: kiln, error: kilnError } = await this.db
      .from('kontikkis')
      .select('id, use_model')
      .eq('id', payload.kontikki_id)
      .maybeSingle();
    if (kilnError) throw new BadRequestException(kilnError.message);
    if (!kiln || kiln.use_model !== 'mobile') {
      throw new BadRequestException('Only a mobile kiln leaves biochar on the field.');
    }
    const { data, error } = await this.db
      .from('on_site_stores')
      .insert({
        operator_id: user.id,
        kontikki_id: payload.kontikki_id,
        pyrolysis_batch_id: payload.pyrolysis_batch_id ?? null,
        batch_label: payload.batch_label?.trim() || null,
        kiln_use: 'mobile',
        photo_url: payload.photo_url,
        photo_metadata: payload.photo_metadata ?? null,
        stored_at: payload.stored_at,
      })
      .select('*')
      .single();
    if (error || !data) throw new BadRequestException(error?.message ?? 'Could not save the pile.');
    return data;
  }

  async listTransports(user: AuthenticatedUser) {
    this.assertAccess(user);
    const { data, error } = await this.db
      .from('bag_transports')
      .select('*, bag_transport_items ( qr_code, weight_kg, packed_bag_id )')
      .order('departed_at', { ascending: false });
    if (error) throw new BadRequestException(error.message);
    return data ?? [];
  }

  async createTransport(user: AuthenticatedUser, payload: BagTransportPayload) {
    this.assertAccess(user);
    const destination = payload.destination?.trim();
    const codes = [
      ...new Set(
        (payload.bag_qr_codes ?? [])
          .map((code) => normalizeBagQrCode(code))
          .filter((code): code is string => Boolean(code)),
      ),
    ];
    if (!destination || !payload.departed_at || codes.length === 0) {
      throw new BadRequestException('Choose the bags, where they are going, and when they leave.');
    }
    const bags = [];
    for (const code of codes) {
      const { data, error } = await this.db
        .from('packed_biochar_bags')
        .select('id, qr_code, weight_kg')
        .ilike('qr_code', escapeIlikeExact(code))
        .limit(1);
      if (error) throw new BadRequestException(error.message);
      const bag = data?.[0];
      if (!bag) throw new BadRequestException(`Pack and sync bag ${code} before this trip.`);
      const { data: used, error: usedError } = await this.db
        .from('bag_transport_items')
        .select('packed_bag_id')
        .eq('packed_bag_id', bag.id)
        .limit(1);
      if (usedError) throw new BadRequestException(usedError.message);
      if (used?.length) throw new BadRequestException(`Bag ${code} is already on a trip.`);
      bags.push(bag);
    }
    const { data: trip, error } = await this.db
      .from('bag_transports')
      .insert({
        operator_id: user.id,
        destination,
        departed_at: payload.departed_at,
        photo_url: payload.photo_url ?? null,
        photo_metadata: payload.photo_metadata ?? null,
      })
      .select('id')
      .single();
    if (error || !trip) throw new BadRequestException(error?.message ?? 'Could not save the trip.');
    const { error: itemError } = await this.db.from('bag_transport_items').insert(
      bags.map((bag) => ({
        transport_id: trip.id,
        packed_bag_id: bag.id,
        qr_code: bag.qr_code,
        weight_kg: bag.weight_kg,
      })),
    );
    if (itemError) {
      await this.db.from('bag_transports').delete().eq('id', trip.id);
      throw new BadRequestException(itemError.message);
    }
    return this.listTransports(user).then((rows) => rows.find((row) => row.id === trip.id) ?? trip);
  }
}
