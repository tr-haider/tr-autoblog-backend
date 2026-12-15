import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.constants';
import type { Database } from '../database/drizzle.provider';
import { blogDrafts, type NewBlogDraft } from '../database/schema';
import type {
  BlogDraftStatus,
  CreateBlogDraftDto,
  UpdateBlogDraftDto,
} from './blog-drafts.dto';

const summarySelect = {
  id: blogDrafts.id,
  title: blogDrafts.title,
  status: blogDrafts.status,
  currentStep: blogDrafts.currentStep,
  blog: blogDrafts.blog,
  createdAt: blogDrafts.createdAt,
  updatedAt: blogDrafts.updatedAt,
};

@Injectable()
export class BlogDraftsService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  private owned(userId: string, id: string) {
    return and(
      eq(blogDrafts.id, id),
      eq(blogDrafts.userId, userId),
      isNull(blogDrafts.deletedAt),
    );
  }

  async list(userId: string, status?: BlogDraftStatus) {
    const rows = await this.db
      .select(summarySelect)
      .from(blogDrafts)
      .where(
        and(
          eq(blogDrafts.userId, userId),
          isNull(blogDrafts.deletedAt),
          status ? eq(blogDrafts.status, status) : undefined,
        ),
      )
      .orderBy(desc(blogDrafts.updatedAt));

    // Keep the list light: expose word count only, not the full blog body
    return rows.map(({ blog, ...rest }) => ({
      ...rest,
      wordCount:
        blog && typeof blog.wordCount === 'number' ? blog.wordCount : null,
    }));
  }

  async get(userId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(blogDrafts)
      .where(this.owned(userId, id))
      .limit(1);
    if (!row) throw new NotFoundException('Blog not found');
    return row;
  }

  async create(userId: string, dto: CreateBlogDraftDto) {
    const values: NewBlogDraft = {
      userId,
      title: dto.title ?? '',
      currentStep: dto.currentStep ?? 0,
      state: dto.state ?? {},
      createdBy: userId,
      updatedBy: userId,
    };
    const [row] = await this.db.insert(blogDrafts).values(values).returning();
    return row;
  }

  async update(userId: string, id: string, dto: UpdateBlogDraftDto) {
    const patch: Partial<NewBlogDraft> = { updatedBy: userId };
    if (dto.title !== undefined) patch.title = dto.title;
    if (dto.currentStep !== undefined) patch.currentStep = dto.currentStep;
    if (dto.state !== undefined) patch.state = dto.state;
    if (dto.status !== undefined) patch.status = dto.status;
    if (dto.blog !== undefined) patch.blog = dto.blog;

    const [row] = await this.db
      .update(blogDrafts)
      .set(patch)
      .where(this.owned(userId, id))
      .returning();
    if (!row) throw new NotFoundException('Blog not found');
    return row;
  }

  async remove(userId: string, id: string) {
    const [row] = await this.db
      .update(blogDrafts)
      .set({ deletedAt: new Date(), deletedBy: userId })
      .where(this.owned(userId, id))
      .returning({ id: blogDrafts.id });
    if (!row) throw new NotFoundException('Blog not found');
    return { success: true };
  }
}
