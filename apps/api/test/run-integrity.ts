import { startVitest } from 'vitest/node';
import { loadRootEnv } from '../src/database/database-config.js';

// Cargar NODE_ENV antes de que Vitest establezca su valor por defecto.
loadRootEnv();
const tests = await startVitest([], {
  config: false,
  include: ['test/**/*.db-spec.ts'],
  run: true,
});
await tests.close();
