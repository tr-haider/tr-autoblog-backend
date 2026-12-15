import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.constants';
import type { Database } from '../database/drizzle.provider';
import { refRoles } from '../database/schema';

@Injectable()
export class RolesService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async findByCode(code: string) {
    const [role] = await this.db
      .select()
      .from(refRoles)
      .where(and(eq(refRoles.code, code), isNull(refRoles.deletedAt)))
      .limit(1);

    if (!role) {
      throw new NotFoundException(`Role "${code}" not found. Run db:seed.`);
    }

    return role;
  }

  async findById(id: string) {
    const [role] = await this.db
      .select()
      .from(refRoles)
      .where(and(eq(refRoles.id, id), isNull(refRoles.deletedAt)))
      .limit(1);

    return role ?? null;
  }
}
