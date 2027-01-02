import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AuthUser } from '../auth/auth-user.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { AuthGuard } from '../auth/auth.guard';
import {
  MobileLocalDraftsService,
  type MobileLocalDraftItem,
} from './mobile-local-drafts.service';

@Controller('mobile-local-drafts')
@UseGuards(AuthGuard)
export class MobileLocalDraftsController {
  constructor(private readonly drafts: MobileLocalDraftsService) {}

  @Get()
  list(@AuthUser() user: AuthenticatedUser) {
    return this.drafts.list(user);
  }

  @Post()
  upsert(
    @AuthUser() user: AuthenticatedUser,
    @Body() body: { items?: MobileLocalDraftItem[] },
  ) {
    return this.drafts.upsertFromPhone(user, body.items ?? []);
  }
}
