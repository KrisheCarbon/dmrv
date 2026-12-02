import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AuthUser } from '../auth/auth-user.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuthGuard } from '../auth/auth.guard';
import {
  KilnCustodyService,
  type BagTransportPayload,
  type OnSiteStorePayload,
} from './kiln-custody.service';

@Controller('kiln-custody')
@UseGuards(AuthGuard)
export class KilnCustodyController {
  constructor(private readonly kilnCustodyService: KilnCustodyService) {}

  @Get('stores')
  stores(@AuthUser() user: AuthenticatedUser) {
    return this.kilnCustodyService.listStores(user);
  }

  @Post('stores')
  createStore(@AuthUser() user: AuthenticatedUser, @Body() payload: OnSiteStorePayload) {
    return this.kilnCustodyService.createStore(user, payload);
  }

  @Get('transports')
  transports(@AuthUser() user: AuthenticatedUser) {
    return this.kilnCustodyService.listTransports(user);
  }

  @Post('transports')
  createTransport(@AuthUser() user: AuthenticatedUser, @Body() payload: BagTransportPayload) {
    return this.kilnCustodyService.createTransport(user, payload);
  }
}
