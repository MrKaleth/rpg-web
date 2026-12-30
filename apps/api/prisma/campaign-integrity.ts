import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { Client } from 'pg';
import {
  assertLocalDevelopment,
  getDatabaseUrl,
  loadRootEnv,
} from '../src/database/database-config.js';
import { parseIntegrityReference } from './integrity-reference.js';

const classic = [
  'users',
  'parties',
  'characters',
  'adventure_runs',
  'combats',
  'adventure_rewards',
] as const;
const current = [...classic, 'campaign_runs'] as const;
type Table = (typeof current)[number];
type Row = Record<string, unknown>;
type Dataset = Partial<Record<Table, Row[]>>;

class CheckError extends Error {}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// El orden global es el del protocolo de 7C. Solo se ordenan las claves dentro de cada fila.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== 'object' || value === null) return value;
  const record = value as Row;
  return Object.fromEntries(
    Object.keys(record)
      .sort()
      .map((key) => [key, canonical(record[key])]),
  );
}

function primaryKey(table: Table) {
  return table === 'adventure_rewards' ? 'adventure_run_id' : 'id';
}

function fingerprint(data: Dataset, columns: Map<string, string[]>) {
  const tables = Object.entries(data).map(([table, rows]) => {
    const key = primaryKey(table as Table);
    return [
      table,
      {
        columns: columns.get(table),
        count: rows.length,
        rows: rows.map((row) => ({ id: row[key], sha256: hash(row) })),
        sha256: hash(rows),
      },
    ];
  });
  return { tables: Object.fromEntries(tables), sha256: hash(data) };
}

async function inspect(client: Client, mode: string, database: string) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL TIME ZONE 'UTC'");
  const {
    rows: [identity],
  } = await client.query<{
    database: string;
    username: string;
    server: string;
    port: number;
    schema: string;
    postgres: string;
    capturedAt: Date;
  }>(`SELECT current_database() AS database, current_user AS username, current_schema() AS schema,
            host(inet_server_addr()) AS server, inet_server_port() AS port,
            current_setting('server_version') AS postgres, transaction_timestamp() AS "capturedAt"`);
  if (
    identity.database !== database ||
    identity.username !== process.env['POSTGRES_USER'] ||
    !['127.0.0.1', '::1'].includes(identity.server) ||
    identity.port !== Number(process.env['POSTGRES_PORT']) ||
    identity.schema !== 'public'
  )
    throw new CheckError('La identidad PostgreSQL no coincide con el destino local.');

  const { rows: migrations } = await client.query<{
    name: string;
    checksum: string;
    applied: boolean;
  }>(
    `SELECT migration_name AS name, checksum, finished_at IS NOT NULL AS applied
       FROM public._prisma_migrations WHERE rolled_back_at IS NULL ORDER BY migration_name`,
  );
  const before = mode === 'pre';
  if (migrations.length !== (before ? 3 : 4) || migrations.some((migration) => !migration.applied))
    throw new CheckError('El historial de migraciones no corresponde a la fase solicitada.');

  const { rows: fields } = await client.query<{ name: string; columns: string[] }>(
    `SELECT table_name AS name, array_agg(column_name::text ORDER BY ordinal_position) AS columns
       FROM information_schema.columns WHERE table_schema = 'public' AND table_name = ANY($1)
       GROUP BY table_name`,
    [current],
  );
  const columns = new Map(fields.map(({ name, columns }) => [name, columns]));
  if (
    columns.has('campaign_runs') === before ||
    columns.get('parties')?.includes('campaign_run_id') === before ||
    columns.get('characters')?.includes('protagonist_ordinal') === before
  )
    throw new CheckError('Las columnas de C1 no corresponden a la fase solicitada.');

  const data: Dataset = {};
  // Los identificadores proceden exclusivamente de la lista cerrada de tablas y PK.
  for (const table of before ? classic : current) {
    const { rows } = await client.query<{ data: Row }>(
      `SELECT to_jsonb(t) AS data FROM public.${table} AS t ORDER BY t.${primaryKey(table)}`,
    );
    data[table] = rows.map((row) => canonical(row.data) as Row);
  }
  await client.query('COMMIT');

  const report = { identity, migrations };
  if (before) return { ...report, historical: fingerprint(data, columns) };
  const complete = fingerprint(data, columns);
  if (mode === 'full') return { ...report, complete };

  // Solo inmediatamente después de migrar, con todos los escritores parados.
  if (data.campaign_runs?.length)
    throw new CheckError('La tabla campaign_runs ya contiene partidas.');
  delete data.campaign_runs;
  for (const [table, field] of [
    ['parties', 'campaign_run_id'],
    ['characters', 'protagonist_ordinal'],
  ] as const) {
    for (const row of data[table] ?? []) {
      if (row[field] !== null) throw new CheckError(`Valor inesperado en ${table}.${field}.`);
      delete row[field];
    }
    columns.set(
      table,
      (columns.get(table) ?? []).filter((name) => name !== field),
    );
  }
  return { ...report, historical: fingerprint(data, columns), complete };
}

async function run() {
  const [mode, database, reference, ...extra] = process.argv.slice(2);
  if (
    !['pre', 'post', 'full'].includes(mode) ||
    !database ||
    extra.length ||
    (mode === 'post' && !reference) ||
    (mode === 'full' && reference)
  )
    throw new CheckError('Uso: pre BASE [previa.json] | post BASE previa.json | full BASE');
  if (database !== process.env['POSTGRES_DB'])
    throw new CheckError(
      'Define POSTGRES_DB en el proceso y pasa ese mismo nombre como argumento.',
    );
  loadRootEnv();
  assertLocalDevelopment();
  const client = new Client({ connectionString: getDatabaseUrl(), connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    const report = await inspect(client, mode, database);
    if (reference) {
      const saved = parseIntegrityReference(readFileSync(reference, 'utf8'));
      if (
        !saved ||
        typeof saved !== 'object' ||
        !('historical' in saved) ||
        !('historical' in report) ||
        !isDeepStrictEqual(saved.historical, report.historical) ||
        !('migrations' in saved) ||
        !isDeepStrictEqual(saved.migrations, report.migrations.slice(0, 3))
      )
        throw new CheckError(
          'La proyección histórica o las tres migraciones no coinciden con la referencia.',
        );
    }
    console.log(JSON.stringify(report));
  } finally {
    await client.end();
  }
}

try {
  await run();
} catch (error) {
  console.error(
    error instanceof CheckError
      ? error.message
      : 'No se pudo verificar el destino o leer el manifiesto.',
  );
  process.exitCode = 1;
}
