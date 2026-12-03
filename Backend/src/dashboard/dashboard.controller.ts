import { Controller, ForbiddenException, Get, Inject, UseGuards } from '@nestjs/common';
import type { DatabaseClient } from '@krishecarbon/shared';
import { canAccessWebPortal } from '@krishecarbon/shared';
import { AuthUser } from '../auth/auth-user.decorator';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthenticatedUser } from '../auth/auth.types';
import { DATABASE_CLIENT } from '../database/database.module';

@Controller('dashboard')
@UseGuards(AuthGuard)
export class DashboardController {
  constructor(@Inject(DATABASE_CLIENT) private readonly db: DatabaseClient) {}

  @Get('counts')
  async counts(@AuthUser() user: AuthenticatedUser) {
    if (!canAccessWebPortal(user.role)) {
      throw new ForbiddenException('You cannot view these counts.');
    }

    const [
      zones,
      kontikkis,
      farms,
      supervisors,
      climapreneurs,
      pendingIntents,
      clusters,
      partners,
    ] = await Promise.all([
      this.count('zones'),
      this.count('kontikkis'),
      this.count('farms'),
      this.count('users', 'role', 'supervisor'),
      this.count('users', 'role', 'climapreneur'),
      this.count('roi_intents', 'status', 'pending'),
      this.count('clusters'),
      this.countActive('partner_organizations'),
    ]);

    return {
      zones,
      kontikkis,
      farms,
      supervisors,
      climapreneurs,
      pendingIntents,
      clusters,
      partners,
    };
  }

  private async count(table: string, column?: string, value?: string): Promise<number> {
    let query = this.db.from(table).select('*', { count: 'exact', head: true });
    if (column && value) query = query.eq(column, value);
    const { count, error } = await query;
    if (error) return 0;
    return count ?? 0;
  }

  /** Matches the partners list, which hides soft-deleted organisations. */
  private async countActive(table: string): Promise<number> {
    const { count, error } = await this.db
      .from(table)
      .select('*', { count: 'exact', head: true })
      .is('deleted_at', null);
    if (error) return 0;
    return count ?? 0;
  }
}
