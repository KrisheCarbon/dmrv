import { Module } from '@nestjs/common';
import { EvidenceFingerprintsModule } from '../evidence-fingerprints/evidence-fingerprints.module';
import { PyrolysisBatchesController } from './pyrolysis-batches.controller';
import { PyrolysisBatchesService } from './pyrolysis-batches.service';

@Module({
  imports: [EvidenceFingerprintsModule],
  controllers: [PyrolysisBatchesController],
  providers: [PyrolysisBatchesService],
  exports: [PyrolysisBatchesService],
})
export class PyrolysisBatchesModule {}
