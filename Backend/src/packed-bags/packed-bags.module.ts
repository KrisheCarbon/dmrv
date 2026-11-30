import { Module } from '@nestjs/common';
import { PackedBagsController } from './packed-bags.controller';
import { PackedBagsService } from './packed-bags.service';

@Module({
  controllers: [PackedBagsController],
  providers: [PackedBagsService],
  exports: [PackedBagsService],
})
export class PackedBagsModule {}
