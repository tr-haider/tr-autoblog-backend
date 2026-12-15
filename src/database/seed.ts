import 'dotenv/config';
import { eq, isNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from './postgres';
import * as schema from './schema';

const ROLES = [
  {
    code: 'admin',
    name: 'Admin',
    description: 'Full system access',
  },
  {
    code: 'user',
    name: 'User',
    description: 'Standard application access',
  },
] as const;

async function seed() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required to run seed');
  }

  const client = postgres(connectionString, { prepare: false, max: 1 });
  const db = drizzle(client, { schema });

  try {
    for (const role of ROLES) {
      const existing = await db
        .select({ id: schema.refRoles.id })
        .from(schema.refRoles)
        .where(eq(schema.refRoles.code, role.code))
        .limit(1);

      if (existing.length > 0) {
        console.log(`Role "${role.code}" already exists — skipping`);
        continue;
      }

      await db.insert(schema.refRoles).values({
        code: role.code,
        name: role.name,
        description: role.description,
      });
      console.log(`Seeded role "${role.code}"`);
    }

    const roles = await db
      .select({
        code: schema.refRoles.code,
        name: schema.refRoles.name,
      })
      .from(schema.refRoles)
      .where(isNull(schema.refRoles.deletedAt));

    console.log('Roles in database:', roles);
  } finally {
    await client.end();
  }
}

seed().catch((error) => {
  console.error('Seed failed:', error);
  process.exit(1);
});
