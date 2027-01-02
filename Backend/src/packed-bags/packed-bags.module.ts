import { Module } from '@nestjs/common';
import { MobileNetworkModule } from '../mobile-network/mobile-network.module';
import { PackedBagsController } from './packed-bags.controller';
import { PackedBagsService } from './packed-bags.service';

@Module({
  imports: [MobileNetworkModule],
  controllers: [PackedBagsController],
  providers: [PackedBagsService],
  exports: [PackedBagsService],
})
export class PackedBagsModule {}
