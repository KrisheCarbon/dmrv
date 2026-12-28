import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Put,
  UseGuards,
} from '@nestjs/common';
import type {
  SubmitPyrolysisBatchStatusPayload,
  UpdatePyrolysisBatchYieldPayload,
} from '@krishecarbon/shared';
import { AuthUser } from '../auth/auth-user.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuthGuard } from '../auth/auth.guard';
import { PyrolysisBatchesService } from './pyrolysis-batches.service';

@Controller('pyrolysis-batches')
@UseGuards(AuthGuard)
export class PyrolysisBatchesController {
  constructor(private readonly pyrolysisBatchesService: PyrolysisBatchesService) {}

  @Get()
  list(@AuthUser() user: AuthenticatedUser) {
    return this.pyrolysisBatchesService.list(user);
  }

  @Get(':id')
  getOne(@AuthUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.pyrolysisBatchesService.findById(user, id);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@AuthUser() user: AuthenticatedUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.pyrolysisBatchesService.remove(user, id);
  }

  @Put(':id/batch-status')
  submitBatchStatus(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: SubmitPyrolysisBatchStatusPayload,
  ) {
    return this.pyrolysisBatchesService.submitBatchStatus(user, id, body);
  }

  @Patch(':id/yield')
  updateYield(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: UpdatePyrolysisBatchYieldPayload,
  ) {
    return this.pyrolysisBatchesService.updateYield(user, id, body.yield_percent);
  }

  @Patch(':id/volume-percent')
  updateVolumePercent(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: { volume_percent?: number | null },
  ) {
    return this.pyrolysisBatchesService.updateVolumePercent(user, id, body.volume_percent);
  }
}
