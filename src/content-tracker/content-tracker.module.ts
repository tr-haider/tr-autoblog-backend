import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ContentTrackerController } from './content-tracker.controller';
import { ContentTrackerService } from './content-tracker.service';

@Module({
  imports: [AuthModule],
  controllers: [ContentTrackerController],
  providers: [ContentTrackerService],
  exports: [ContentTrackerService],
})
export class ContentTrackerModule {}
