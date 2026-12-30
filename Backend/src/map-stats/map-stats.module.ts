import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { SensorReadingsModule } from '../sensor-readings/sensor-readings.module';
import { MapStatsController } from './map-stats.controller';
import { MapStatsService } from './map-stats.service';
import { KilnRunStatsService } from './kiln-run-stats.service';

@Module({
  imports: [AuthModule, SensorReadingsModule],
  controllers: [MapStatsController],
  providers: [MapStatsService, KilnRunStatsService],
})
export class MapStatsModule {}
