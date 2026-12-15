import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { BlogDraftsController } from './blog-drafts.controller';
import { BlogDraftsService } from './blog-drafts.service';

@Module({
  imports: [AuthModule],
  controllers: [BlogDraftsController],
  providers: [BlogDraftsService],
})
export class BlogDraftsModule {}
