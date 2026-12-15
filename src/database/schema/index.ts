import { relations } from 'drizzle-orm';
import {
  AnyPgColumn,
  boolean,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

/** Shared audit columns — factory so each table gets its own column instances */
function auditColumns() {
  return {
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdBy: uuid('created_by').references((): AnyPgColumn => users.id, {
      onDelete: 'set null',
    }),
    updatedBy: uuid('updated_by').references((): AnyPgColumn => users.id, {
      onDelete: 'set null',
    }),
    deletedBy: uuid('deleted_by').references((): AnyPgColumn => users.id, {
      onDelete: 'set null',
    }),
  };
}

export const refRoles = pgTable('ref_roles', {
  id: uuid('id').defaultRandom().primaryKey(),
  code: varchar('code', { length: 50 }).notNull().unique(),
  name: varchar('name', { length: 100 }).notNull(),
  description: text('description'),
  ...auditColumns(),
});

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  fullName: varchar('full_name', { length: 255 }),
  roleId: uuid('role_id')
    .notNull()
    .references(() => refRoles.id),
  isActive: boolean('is_active').notNull().default(true),
  emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
  verificationCode: varchar('verification_code', { length: 6 }),
  verificationExpiresAt: timestamp('verification_expires_at', {
    withTimezone: true,
  }),
  ...auditColumns(),
});

export const refRolesRelations = relations(refRoles, ({ many }) => ({
  users: many(users),
}));

export const usersRelations = relations(users, ({ one }) => ({
  role: one(refRoles, {
    fields: [users.roleId],
    references: [refRoles.id],
  }),
}));

export const blogDrafts = pgTable('blog_drafts', {
  id: uuid('id').defaultRandom().primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  title: varchar('title', { length: 500 }).notNull().default(''),
  /** 'draft' | 'completed' */
  status: varchar('status', { length: 20 }).notNull().default('draft'),
  currentStep: integer('current_step').notNull().default(0),
  /** Full generator form state so the user can resume or edit any step */
  state: jsonb('state').$type<Record<string, unknown>>().notNull().default({}),
  /** Generated blog post, set when status becomes 'completed' */
  blog: jsonb('blog').$type<Record<string, unknown>>(),
  ...auditColumns(),
});

export type RefRole = typeof refRoles.$inferSelect;
export type NewRefRole = typeof refRoles.$inferInsert;
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type BlogDraft = typeof blogDrafts.$inferSelect;
export type NewBlogDraft = typeof blogDrafts.$inferInsert;
