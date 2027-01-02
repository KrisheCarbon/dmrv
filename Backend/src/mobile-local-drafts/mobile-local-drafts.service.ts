import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import { canAccessMobileApp, canAccessWebPortal } from '@krishecarbon/shared';
import { DATABASE_CLIENT } from '../database/database.module';
import type { AuthenticatedUser } from '../auth/auth.types';

export type MobileLocalDraftItem = {
  entity_type: string;
  local_id: string;
  payload: Record<string, unknown>;
};

@Injectable()
export class MobileLocalDraftsService {
  constructor(@Inject(DATABASE_CLIENT) private readonly db: DatabaseClient) {}

  async upsertFromPhone(
    user: AuthenticatedUser,
    items: MobileLocalDraftItem[],
  ): Promise<{ saved: number }> {
    if (!canAccessMobileApp(user.role)) {
      throw new ForbiddenException('Not allowed to upload field drafts.');
    }
    if (!Array.isArray(items)) {
      throw new BadRequestException('Send the drafts as a list.');
    }

    const now = new Date().toISOString();
    const rows = items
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
      .slice(0, 400)
      .map((item) => ({
        operator_id: user.id,
        entity_type: item.entity_type.trim().slice(0, 80),
        local_id: item.local_id.trim().slice(0, 120),
        payload: item.payload,
        captured_at: now,
        updated_at: now,
      }));

    if (rows.length === 0) return { saved: 0 };

    const { error } = await this.db.from('mobile_local_drafts').upsert(rows, {
      onConflict: 'operator_id,entity_type,local_id',
    });
    if (error) throw new BadRequestException(error.message);
    return { saved: rows.length };
  }

  async list(user: AuthenticatedUser) {
    if (!canAccessWebPortal(user.role)) {
      throw new ForbiddenException('Not allowed to view field drafts.');
    }
    const { data, error } = await this.db
      .from('mobile_local_drafts')
      .select('id, operator_id, entity_type, local_id, payload, captured_at, updated_at')
      .order('updated_at', { ascending: false })
      .limit(2000);
    if (error) throw new BadRequestException(error.message);
    return data ?? [];
  }
}
