import { Body, Controller, Delete, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthUser } from '../auth/auth-user.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuthGuard } from '../auth/auth.guard';
import {
  ProductionBatchesService,
  type AddBatchSitePayload,
  type AssignKilnPayload,
  type CreateProductionBatchPayload,
  type DensityPayload,
  type PlacesPayload,
  type SetFeedstockClassPayload,
  type SetFeedstockPayload,
  type SetModelPayload,
} from './production-batches.service';

@Controller('production-batches')
@UseGuards(AuthGuard)
export class ProductionBatchesController {
  constructor(private readonly batches: ProductionBatchesService) {}

  @Get()
  list(@AuthUser() user: AuthenticatedUser) {
    return this.batches.list(user);
  }

  @Get('kiln-feedstock')
  kilnFeedstock(
    @AuthUser() user: AuthenticatedUser,
    @Query('kontikki_id') kontikkiId: string,
  ) {
    return this.batches.kilnFeedstock(user, kontikkiId);
  }

  @Get(':id')
  getOne(@AuthUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.batches.findById(user, id);
  }

  @Post()
  create(
    @AuthUser() user: AuthenticatedUser,
    @Body() body: CreateProductionBatchPayload,
  ) {
    return this.batches.create(user, body);
  }

  @Patch(':id/feedstock')
  setFeedstock(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: SetFeedstockPayload,
  ) {
    return this.batches.setFeedstock(user, id, body);
  }

  @Patch(':id/feedstock-class')
  setFeedstockClass(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: SetFeedstockClassPayload,
  ) {
    return this.batches.setFeedstockClass(user, id, body);
  }

  @Patch(':id/model')
  setModel(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: SetModelPayload,
  ) {
    return this.batches.setModel(user, id, body);
  }

  @Post(':id/sites')
  addSite(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: AddBatchSitePayload,
  ) {
    return this.batches.addSite(user, id, body);
  }

  @Patch(':id/sites/:siteId')
  updateSite(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('siteId') siteId: string,
    @Body() body: AddBatchSitePayload,
  ) {
    return this.batches.updateSite(user, id, siteId, body);
  }

  @Patch(':id/places')
  setPlaces(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: PlacesPayload,
  ) {
    return this.batches.setPlaces(user, id, body);
  }

  @Post(':id/kilns')
  assignKiln(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: AssignKilnPayload,
  ) {
    return this.batches.assignKiln(user, id, body);
  }

  @Delete(':id/kilns/:kilnId')
  unassignKiln(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('kilnId') kilnId: string,
  ) {
    return this.batches.unassignKiln(user, id, kilnId);
  }

  @Patch(':id/kilns/:kilnId/density')
  saveDensity(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Param('kilnId') kilnId: string,
    @Body() body: DensityPayload,
  ) {
    return this.batches.saveDensity(user, id, kilnId, body);
  }
}
