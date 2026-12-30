import { Client } from 'pg';
import { startVitest } from 'vitest/node';
import {
  assertLocalDevelopment,
  getDatabaseUrl,
  loadRootEnv,
} from '../src/database/database-config.js';

// Los recibos confirmados sobreviven al DELETE ordinario. La base desechable se
// selecciona en el proceso, antes de cargar .env y antes de arrancar los workers.
const target = process.env['POSTGRES_DB'];
if (
  !target ||
  target.length > 63 ||
  !/^rpg(?:_[a-z0-9]+)+$/.test(target) ||
  !target.split('_').some((part) => ['test', 'tests', 'integration', 'audit'].includes(part))
) {
  throw new Error(
    'Define POSTGRES_DB con una base temporal rpg_ y un segmento test, tests, integration o audit.',
  );
}

loadRootEnv();
assertLocalDevelopment();
if (process.env['PGOPTIONS']) throw new Error('Quita PGOPTIONS antes de ejecutar la integración.');

const client = new Client({
  connectionString: getDatabaseUrl(),
  connectionTimeoutMillis: 5000,
  options: '-c default_transaction_read_only=on',
});
async function checkTarget() {
  try {
    await client.connect();
    const {
      rows: [row],
    } = await client.query<{
      database: string;
      username: string;
      owner: string;
      schema: string;
      port: number;
      server: string;
      oid: number;
    }>(`SELECT current_database() AS database, current_user AS username, current_schema() AS schema,
    host(inet_server_addr()) AS server, inet_server_port() AS port,
    oid, pg_get_userbyid(datdba) AS owner FROM pg_catalog.pg_database WHERE datname=current_database()`);
    const host = process.env['POSTGRES_HOST'];
    if (
      !row ||
      row.database !== target ||
      !row.oid ||
      row.username !== process.env['POSTGRES_USER'] ||
      row.owner !== row.username ||
      row.schema !== 'public' ||
      row.port !== Number(process.env['POSTGRES_PORT']) ||
      !['127.0.0.1', '::1'].includes(row.server) ||
      (host !== 'localhost' && row.server !== host)
    ) {
      throw new Error('La conexión de integración no corresponde al destino local seleccionado.');
    }
    return row;
  } finally {
    await client.end();
  }
}

const verified = await checkTarget();
const tests = await startVitest([], {
  config: false,
  include: ['test/**/*.db-spec.ts'],
  // Fijar también la dirección resuelta si localhost ofrece IPv4 e IPv6.
  env: {
    NODE_ENV: 'development',
    POSTGRES_DB: verified.database,
    POSTGRES_HOST: verified.server,
    POSTGRES_PORT: String(verified.port),
    POSTGRES_USER: verified.username,
  },
  run: true,
});
await tests.close();
