import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OnlineTrainingsController } from './online-trainings.controller';
import { OnlineTrainingsService } from './online-trainings.service';

@Module({
  imports: [AuthModule],
  controllers: [OnlineTrainingsController],
  providers: [OnlineTrainingsService],
})
export class OnlineTrainingsModule {}
