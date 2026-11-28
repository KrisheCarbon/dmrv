import { Module } from '@nestjs/common';
import { PyrolysisBatchesModule } from '../pyrolysis-batches/pyrolysis-batches.module';
import { VerificationReportsController } from './verification-reports.controller';
import { RainbowRecordsService } from './rainbow-records.service';
import { VerificationReportsService } from './verification-reports.service';

@Module({
  imports: [PyrolysisBatchesModule],
  controllers: [VerificationReportsController],
  providers: [VerificationReportsService, RainbowRecordsService],
  exports: [RainbowRecordsService],
})
export class VerificationReportsModule {}
