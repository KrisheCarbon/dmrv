import { Module } from '@nestjs/common';
import { FieldDevicesController } from './field-devices.controller';
import { FieldDevicesService } from './field-devices.service';

@Module({
  controllers: [FieldDevicesController],
  providers: [FieldDevicesService],
})
export class FieldDevicesModule {}
