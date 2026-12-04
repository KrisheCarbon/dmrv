import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ObjectStorageModule } from '../object-storage/object-storage.module';
import { InspectionsController } from './inspections.controller';
import { InspectionsService } from './inspections.service';
import { ProductionBatchSamplesController } from './production-batch-samples.controller';
import { ProductionBatchSamplesService } from './production-batch-samples.service';
import { SampleRemaindersController } from './sample-remainders.controller';
import { SampleRemaindersService } from './sample-remainders.service';
import { SiteCompositeSamplesController } from './site-composite-samples.controller';
import { SiteCompositeSamplesService } from './site-composite-samples.service';
import { TrainingSessionsController } from './training-sessions.controller';
import { TrainingSessionsService } from './training-sessions.service';

@Module({
  imports: [AuthModule, ObjectStorageModule],
  controllers: [
    TrainingSessionsController,
    InspectionsController,
    SiteCompositeSamplesController,
    ProductionBatchSamplesController,
    SampleRemaindersController,
  ],
  providers: [
    TrainingSessionsService,
    InspectionsService,
    SiteCompositeSamplesService,
    ProductionBatchSamplesService,
    SampleRemaindersService,
  ],
})
export class FieldOperationsModule {}
