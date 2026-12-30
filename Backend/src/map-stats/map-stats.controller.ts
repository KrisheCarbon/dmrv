import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthUser } from '../auth/auth-user.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuthGuard } from '../auth/auth.guard';
import { MapStatsService } from './map-stats.service';
import { KilnRunStatsService } from './kiln-run-stats.service';

@Controller('map-stats')
@UseGuards(AuthGuard)
export class MapStatsController {
  constructor(
    private readonly mapStatsService: MapStatsService,
    private readonly kilnRunStatsService: KilnRunStatsService,
  ) {}

  @Get('farmers')
  farmers(@AuthUser() user: AuthenticatedUser) {
    return this.mapStatsService.farmerStats(user);
  }

  @Get('kiln-runs')
  kilnRuns(@AuthUser() user: AuthenticatedUser) {
    return this.kilnRunStatsService.kilnRunStats(user);
  }
}
