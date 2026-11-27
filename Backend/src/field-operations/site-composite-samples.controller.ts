import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AuthUser } from '../auth/auth-user.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuthGuard } from '../auth/auth.guard';
import { SiteCompositeSamplesService } from './site-composite-samples.service';

@Controller('site-composite-samples')
@UseGuards(AuthGuard)
export class SiteCompositeSamplesController {
  constructor(private readonly samples: SiteCompositeSamplesService) {}

  @Get()
  list(@AuthUser() user: AuthenticatedUser) {
    return this.samples.list(user);
  }

  @Post()
  create(@AuthUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.samples.create(user, body);
  }
}
