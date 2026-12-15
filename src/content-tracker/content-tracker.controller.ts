import {
  Controller,
  Get,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthUser } from '../auth/interfaces/jwt-payload.interface';
import { ContentTrackerRowsQueryDto } from '../dto/content-tracker.dto';
import { ContentTrackerService } from './content-tracker.service';

@Controller('content-tracker')
@UseGuards(JwtAuthGuard)
export class ContentTrackerController {
  constructor(private readonly contentTrackerService: ContentTrackerService) {}

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 15 * 1024 * 1024 },
    }),
  )
  upload(
    @UploadedFile() file: Express.Multer.File,
    @CurrentUser() user: AuthUser,
  ) {
    return this.contentTrackerService.uploadWorkbook(user.id, file);
  }

  @Get('metadata')
  getMetadata(@CurrentUser() user: AuthUser) {
    return this.contentTrackerService.getMetadata(user.id);
  }

  @Get('rows')
  getRows(
    @CurrentUser() user: AuthUser,
    @Query() query: ContentTrackerRowsQueryDto,
  ) {
    return this.contentTrackerService.getRows(user.id, {
      sheet: query.sheet,
      status: query.status,
      search: query.search,
      page: query.page,
      limit: query.limit,
      relevantOnly: Boolean(query.relevantOnly),
    });
  }
}
