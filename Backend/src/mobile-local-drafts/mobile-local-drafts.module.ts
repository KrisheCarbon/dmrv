import { Module } from '@nestjs/common';
import { MobileLocalDraftsController } from './mobile-local-drafts.controller';
import { MobileLocalDraftsService } from './mobile-local-drafts.service';

@Module({
  controllers: [MobileLocalDraftsController],
  providers: [MobileLocalDraftsService],
})
export class MobileLocalDraftsModule {}
