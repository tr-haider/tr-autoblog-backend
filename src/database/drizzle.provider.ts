import { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { drizzle, PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { DRIZZLE } from './database.constants';
import postgres from './postgres';
import * as schema from './schema';

export type Database = PostgresJsDatabase<typeof schema>;

export const drizzleProvider: Provider = {
  provide: DRIZZLE,
  inject: [ConfigService],
  useFactory: (configService: ConfigService): Database => {
    const connectionString = configService.get<string>('database.url');
    if (!connectionString) {
      throw new Error('DATABASE_URL is not configured');
    }

    // prepare: false required for Supabase transaction pooler
    const client = postgres(connectionString, { prepare: false, max: 10 });
    return drizzle(client, { schema });
  },
};
