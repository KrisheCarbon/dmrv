import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PostgresJsonInterceptor } from './postgres-json.interceptor';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from './database/database.module';
import { AuthModule } from './auth/auth.module';
import { HealthModule } from './health/health.module';
import { FarmsModule } from './farms/farms.module';
import { KontikkisModule } from './kontikkis/kontikkis.module';
import { ZonesModule } from './zones/zones.module';
import { PartnersModule } from './partners/partners.module';
import { FeedstocksModule } from './feedstocks/feedstocks.module';
import { MobileNetworkModule } from './mobile-network/mobile-network.module';
import { PyrolysisSessionsModule } from './pyrolysis-sessions/pyrolysis-sessions.module';
import { PyrolysisBatchesModule } from './pyrolysis-batches/pyrolysis-batches.module';
import { ClimapreneursModule } from './climapreneurs/climapreneurs.module';
import { MixingEntriesModule } from './mixing-entries/mixing-entries.module';
import { ApplicationEntriesModule } from './application-entries/application-entries.module';
import { PackedBagsModule } from './packed-bags/packed-bags.module';
import { KilnCustodyModule } from './kiln-custody/kiln-custody.module';
import { BiomassCollectionsModule } from './biomass-collections/biomass-collections.module';
import { KilnBatchesModule } from './kiln-batches/kiln-batches.module';
import { SensorReadingsModule } from './sensor-readings/sensor-readings.module';
import { TrainingsModule } from './trainings/trainings.module';
import { OnlineTrainingsModule } from './online-trainings/online-trainings.module';
import { FarmersNetworkModule } from './farmers-network/farmers-network.module';
import { ClustersModule } from './clusters/clusters.module';
import { VerificationReportsModule } from './verification-reports/verification-reports.module';
import { MapStatsModule } from './map-stats/map-stats.module';
import { FieldActivityModule } from './field-activity/field-activity.module';
import { PaymentsModule } from './payments/payments.module';
import { FieldOperationsModule } from './field-operations/field-operations.module';
import { ProductionBatchesModule } from './production-batches/production-batches.module';
import { ObjectStorageModule } from './object-storage/object-storage.module';
import { UpdatesModule } from './updates/updates.module';
import { MobileLocalDraftsModule } from './mobile-local-drafts/mobile-local-drafts.module';
import { FieldDevicesModule } from './field-devices/field-devices.module';
import { DataProxyController } from './data-proxy/data-proxy.controller';
import { DashboardController } from './dashboard/dashboard.controller';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    DatabaseModule,
    AuthModule,
    HealthModule,
    FarmsModule,
    KontikkisModule,
    ZonesModule,
    PartnersModule,
    FeedstocksModule,
    MobileNetworkModule,
    PyrolysisSessionsModule,
    PyrolysisBatchesModule,
    ClimapreneursModule,
    MixingEntriesModule,
    ApplicationEntriesModule,
    PackedBagsModule,
    KilnCustodyModule,
    BiomassCollectionsModule,
    KilnBatchesModule,
    SensorReadingsModule,
    TrainingsModule,
    OnlineTrainingsModule,
    FarmersNetworkModule,
    ClustersModule,
    VerificationReportsModule,
    MapStatsModule,
    FieldActivityModule,
    PaymentsModule,
    FieldOperationsModule,
    ProductionBatchesModule,
    ObjectStorageModule,
    UpdatesModule,
    MobileLocalDraftsModule,
    FieldDevicesModule,
  ],
  controllers: [AppController, DataProxyController, DashboardController],
  providers: [AppService, { provide: APP_INTERCEPTOR, useClass: PostgresJsonInterceptor }],
})
export class AppModule {}
