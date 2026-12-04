import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { AuthUser } from '../auth/auth-user.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuthGuard } from '../auth/auth.guard';
import { SampleRemaindersService } from './sample-remainders.service';

@Controller('sample-remainders')
@UseGuards(AuthGuard)
export class SampleRemaindersController {
  constructor(private readonly remainders: SampleRemaindersService) {}

  @Get()
  list(@AuthUser() user: AuthenticatedUser) {
    return this.remainders.list(user);
  }

  @Get('farms')
  farms(@AuthUser() user: AuthenticatedUser, @Query('q') query = '') {
    return this.remainders.searchFarms(user, query);
  }

  @Post('weigh')
  weigh(@AuthUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.remainders.weigh(user, body);
  }

  @Post('apply')
  apply(@AuthUser() user: AuthenticatedUser, @Body() body: unknown) {
    return this.remainders.apply(user, body);
  }
}
