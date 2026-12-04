import { Module } from '@nestjs/common';
import { EvidenceFingerprintsModule } from '../evidence-fingerprints/evidence-fingerprints.module';
import { MobileNetworkModule } from '../mobile-network/mobile-network.module';
import { ProductionBatchesModule } from '../production-batches/production-batches.module';
import { PyrolysisSessionsController } from './pyrolysis-sessions.controller';
import { PyrolysisSessionsService } from './pyrolysis-sessions.service';

@Module({
  imports: [MobileNetworkModule, EvidenceFingerprintsModule, ProductionBatchesModule],
  controllers: [PyrolysisSessionsController],
  providers: [PyrolysisSessionsService],
})
export class PyrolysisSessionsModule {}
