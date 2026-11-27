import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ObjectStorageModule } from '../object-storage/object-storage.module';
import { InspectionsController } from './inspections.controller';
import { InspectionsService } from './inspections.service';
import { SiteCompositeSamplesController } from './site-composite-samples.controller';
import { SiteCompositeSamplesService } from './site-composite-samples.service';
import { TrainingSessionsController } from './training-sessions.controller';
import { TrainingSessionsService } from './training-sessions.service';

@Module({
  imports: [AuthModule, ObjectStorageModule],
  controllers: [TrainingSessionsController, InspectionsController, SiteCompositeSamplesController],
  providers: [TrainingSessionsService, InspectionsService, SiteCompositeSamplesService],
})
export class FieldOperationsModule {}
