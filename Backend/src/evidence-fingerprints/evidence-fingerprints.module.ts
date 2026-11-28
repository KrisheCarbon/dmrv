import { Module } from '@nestjs/common';
import { EvidenceFingerprintsService } from './evidence-fingerprints.service';

@Module({
  providers: [EvidenceFingerprintsService],
  exports: [EvidenceFingerprintsService],
})
export class EvidenceFingerprintsModule {}
