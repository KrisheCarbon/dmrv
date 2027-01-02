import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import type { CreatePackedBagPayload } from '@krishecarbon/shared';
import { AuthUser } from '../auth/auth-user.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuthGuard } from '../auth/auth.guard';
import { PackedBagsService } from './packed-bags.service';

@Controller('packed-bags')
@UseGuards(AuthGuard)
export class PackedBagsController {
  constructor(private readonly packedBagsService: PackedBagsService) {}

  @Get('kiln-runs')
  listKilnRuns(@AuthUser() user: AuthenticatedUser) {
    return this.packedBagsService.listPackableKilnRuns(user);
  }

  @Get()
  list(@AuthUser() user: AuthenticatedUser, @Query('qr') qr?: string) {
    if (qr?.trim()) return this.packedBagsService.findByQr(user, qr);
    return this.packedBagsService.listBags(user);
  }

  @Post()
  create(@AuthUser() user: AuthenticatedUser, @Body() payload: CreatePackedBagPayload) {
    return this.packedBagsService.createBag(user, payload);
  }
}
