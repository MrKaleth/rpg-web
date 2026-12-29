import { defineConfig } from 'prisma/config';
import { getDatabaseUrl, loadRootEnv } from './src/database/database-config.js';

loadRootEnv();
const needsConnection = ['migrate', 'db', 'studio'].includes(process.argv[2] ?? '');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: needsConnection ? { url: getDatabaseUrl() } : undefined,
});
