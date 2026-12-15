import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthUser } from '../auth/interfaces/jwt-payload.interface';
import {
  CreateBlogDraftDto,
  ListBlogDraftsQueryDto,
  UpdateBlogDraftDto,
} from './blog-drafts.dto';
import { BlogDraftsService } from './blog-drafts.service';

@Controller('blog-drafts')
@UseGuards(JwtAuthGuard)
export class BlogDraftsController {
  constructor(private readonly service: BlogDraftsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query() query: ListBlogDraftsQueryDto) {
    return this.service.list(user.id, query.status);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateBlogDraftDto) {
    return this.service.create(user.id, dto);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.service.get(user.id, id);
  }

  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBlogDraftDto,
  ) {
    return this.service.update(user.id, id, dto);
  }

  @Delete(':id')
  remove(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.remove(user.id, id);
  }
}
