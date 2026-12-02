import { Module } from '@nestjs/common';
import { KilnCustodyController } from './kiln-custody.controller';
import { KilnCustodyService } from './kiln-custody.service';

@Module({
  controllers: [KilnCustodyController],
  providers: [KilnCustodyService],
})
export class KilnCustodyModule {}
