import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthUser } from '../auth/auth-user.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuthGuard } from '../auth/auth.guard';
import {
  ZonesService,
  type CreateZonePayload,
  type UpdateZonePayload,
} from './zones.service';

@Controller('zones')
@UseGuards(AuthGuard)
export class ZonesController {
  constructor(
    private readonly zonesService: ZonesService,
  ) {}

  @Get()
  list(@AuthUser() user: AuthenticatedUser) {
    return this.zonesService.findAll(user);
  }

  @Get('cluster-claims')
  clusterClaims(@AuthUser() user: AuthenticatedUser) {
    return this.zonesService.listClusterClaims(user);
  }

  @Get(':id')
  getOne(@AuthUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.zonesService.findById(user, id);
  }

  @Post()
  create(
    @AuthUser() user: AuthenticatedUser,
    @Body() body: CreateZonePayload,
  ) {
    return this.zonesService.create(user, body);
  }

  @Patch(':id')
  update(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: UpdateZonePayload,
  ) {
    return this.zonesService.update(user, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@AuthUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.zonesService.remove(user, id);
  }
}
