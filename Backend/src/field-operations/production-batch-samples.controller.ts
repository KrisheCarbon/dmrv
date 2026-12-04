import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { AuthUser } from '../auth/auth-user.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuthGuard } from '../auth/auth.guard';
import { ProductionBatchSamplesService } from './production-batch-samples.service';

@Controller('production-batch-samples')
@UseGuards(AuthGuard)
export class ProductionBatchSamplesController {
  constructor(private readonly samples: ProductionBatchSamplesService) {}

  @Get()
  list(@AuthUser() user: AuthenticatedUser) {
    return this.samples.list(user);
  }

  @Get(':productionBatchId')
  detail(@AuthUser() user: AuthenticatedUser, @Param('productionBatchId') productionBatchId: string) {
    return this.samples.detail(user, productionBatchId);
  }

  @Post()
  create(@AuthUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.samples.create(user, body);
  }

  @Post(':id/receive')
  receive(@AuthUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.samples.receive(user, id);
  }

  @Post(':id/dispatch')
  dispatch(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.samples.dispatch(user, id, body);
  }

  @Post(':id/report')
  report(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.samples.report(user, id, body);
  }
}
