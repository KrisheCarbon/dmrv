import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { AuthUser } from '../auth/auth-user.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuthGuard } from '../auth/auth.guard';
import {
  FieldDevicesService,
  type FieldDeviceDumpBody,
  type FieldDeviceHeartbeat,
} from './field-devices.service';

@Controller('field-devices')
@UseGuards(AuthGuard)
export class FieldDevicesController {
  constructor(private readonly devices: FieldDevicesService) {}

  @Post('heartbeat')
  heartbeat(@AuthUser() user: AuthenticatedUser, @Body() body: FieldDeviceHeartbeat) {
    return this.devices.heartbeat(user, body ?? {});
  }

  @Post('dump')
  dump(@AuthUser() user: AuthenticatedUser, @Body() body: FieldDeviceDumpBody) {
    return this.devices.uploadDump(user, body ?? {});
  }

  @Get()
  list(@AuthUser() user: AuthenticatedUser) {
    return this.devices.list(user);
  }

  @Get(':id')
  detail(@AuthUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.devices.detail(user, id);
  }

  @Post(':id/pull')
  pull(@AuthUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.devices.requestPull(user, id);
  }
}
