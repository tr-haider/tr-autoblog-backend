import {
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const BLOG_DRAFT_STATUSES = ['draft', 'completed'] as const;
export type BlogDraftStatus = (typeof BLOG_DRAFT_STATUSES)[number];

export class CreateBlogDraftDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  title?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  currentStep?: number;

  @IsOptional()
  @IsObject()
  state?: Record<string, unknown>;
}

export class UpdateBlogDraftDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  title?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  currentStep?: number;

  @IsOptional()
  @IsObject()
  state?: Record<string, unknown>;

  @IsOptional()
  @IsIn(BLOG_DRAFT_STATUSES)
  status?: BlogDraftStatus;

  @IsOptional()
  @IsObject()
  blog?: Record<string, unknown>;
}

export class ListBlogDraftsQueryDto {
  @IsOptional()
  @IsIn(BLOG_DRAFT_STATUSES)
  status?: BlogDraftStatus;
}
