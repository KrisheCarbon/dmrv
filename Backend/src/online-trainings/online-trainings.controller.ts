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
  OnlineTrainingsService,
  type SaveOnlineTrainingPayload,
} from './online-trainings.service';

@Controller('online-trainings')
@UseGuards(AuthGuard)
export class OnlineTrainingsController {
  constructor(private readonly onlineTrainings: OnlineTrainingsService) {}

  @Get()
  list(@AuthUser() user: AuthenticatedUser) {
    return this.onlineTrainings.list(user);
  }

  @Get('stats')
  stats(@AuthUser() user: AuthenticatedUser) {
    return this.onlineTrainings.stats(user);
  }

  @Get('stats/:userId')
  statsFor(@AuthUser() user: AuthenticatedUser, @Param('userId') userId: string) {
    return this.onlineTrainings.statsFor(user, userId);
  }

  @Get(':id')
  getOne(@AuthUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.onlineTrainings.findOne(user, id);
  }

  @Post()
  create(@AuthUser() user: AuthenticatedUser, @Body() body: SaveOnlineTrainingPayload) {
    return this.onlineTrainings.create(user, body);
  }

  @Patch(':id')
  update(
    @AuthUser() user: AuthenticatedUser,
    @Param('id') id: string,
    @Body() body: SaveOnlineTrainingPayload,
  ) {
    return this.onlineTrainings.update(user, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@AuthUser() user: AuthenticatedUser, @Param('id') id: string) {
    return this.onlineTrainings.remove(user, id);
  }

  @Post('videos/:videoId/seen')
  @HttpCode(200)
  seen(@AuthUser() user: AuthenticatedUser, @Param('videoId') videoId: string) {
    return this.onlineTrainings.markSeen(user, videoId);
  }

  @Post('videos/:videoId/complete')
  @HttpCode(200)
  complete(@AuthUser() user: AuthenticatedUser, @Param('videoId') videoId: string) {
    return this.onlineTrainings.markComplete(user, videoId);
  }

  @Post('videos/:videoId/uncomplete')
  @HttpCode(200)
  uncomplete(@AuthUser() user: AuthenticatedUser, @Param('videoId') videoId: string) {
    return this.onlineTrainings.markIncomplete(user, videoId);
  }
}
