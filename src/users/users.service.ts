import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { DRIZZLE } from '../database/database.constants';
import type { Database } from '../database/drizzle.provider';
import { refRoles, users, type NewUser } from '../database/schema';

export type UserWithRole = {
  id: string;
  email: string;
  passwordHash: string;
  fullName: string | null;
  roleId: string;
  isActive: boolean;
  emailVerifiedAt: Date | null;
  verificationCode: string | null;
  verificationExpiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  createdBy: string | null;
  updatedBy: string | null;
  deletedBy: string | null;
  role: {
    id: string;
    code: string;
    name: string;
  };
};

const userSelect = {
  id: users.id,
  email: users.email,
  passwordHash: users.passwordHash,
  fullName: users.fullName,
  roleId: users.roleId,
  isActive: users.isActive,
  emailVerifiedAt: users.emailVerifiedAt,
  verificationCode: users.verificationCode,
  verificationExpiresAt: users.verificationExpiresAt,
  createdAt: users.createdAt,
  updatedAt: users.updatedAt,
  deletedAt: users.deletedAt,
  createdBy: users.createdBy,
  updatedBy: users.updatedBy,
  deletedBy: users.deletedBy,
  role: {
    id: refRoles.id,
    code: refRoles.code,
    name: refRoles.name,
  },
};

@Injectable()
export class UsersService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async findByEmail(email: string): Promise<UserWithRole | null> {
    const [row] = await this.db
      .select(userSelect)
      .from(users)
      .innerJoin(refRoles, eq(users.roleId, refRoles.id))
      .where(and(eq(users.email, email), isNull(users.deletedAt)))
      .limit(1);

    return row ?? null;
  }

  async findById(id: string): Promise<UserWithRole | null> {
    const [row] = await this.db
      .select(userSelect)
      .from(users)
      .innerJoin(refRoles, eq(users.roleId, refRoles.id))
      .where(and(eq(users.id, id), isNull(users.deletedAt)))
      .limit(1);

    return row ?? null;
  }

  async create(data: NewUser): Promise<UserWithRole> {
    const [created] = await this.db.insert(users).values(data).returning({
      id: users.id,
    });

    await this.db
      .update(users)
      .set({
        createdBy: created.id,
        updatedBy: created.id,
        updatedAt: new Date(),
      })
      .where(eq(users.id, created.id));

    const user = await this.findById(created.id);
    if (!user) {
      throw new Error('Failed to load user after create');
    }
    return user;
  }

  async setVerificationCode(
    userId: string,
    code: string,
    expiresAt: Date,
  ): Promise<void> {
    await this.db
      .update(users)
      .set({
        verificationCode: code,
        verificationExpiresAt: expiresAt,
        updatedAt: new Date(),
        updatedBy: userId,
      })
      .where(eq(users.id, userId));
  }

  async markEmailVerified(userId: string): Promise<UserWithRole> {
    await this.db
      .update(users)
      .set({
        emailVerifiedAt: new Date(),
        verificationCode: null,
        verificationExpiresAt: null,
        updatedAt: new Date(),
        updatedBy: userId,
      })
      .where(eq(users.id, userId));

    const user = await this.findById(userId);
    if (!user) {
      throw new Error('Failed to load user after email verification');
    }
    return user;
  }
}
