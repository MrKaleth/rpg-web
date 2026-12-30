import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { Client } from 'pg';
import {
  assertLocalDevelopment,
  getDatabaseUrl,
  loadRootEnv,
} from '../src/database/database-config.js';
import {
  buildManifest,
  c1Tables,
  c2Tables,
  CheckError,
  primaryKey,
  type Migration,
  type Mode,
  type Row,
  type Snapshot,
} from './integrity-manifest.js';
import { parseIntegrityReference } from './integrity-reference.js';

function verifyMigrations(mode: Mode, migrations: Migration[]) {
  const count = mode === 'pre' ? 4 : 5;
  const root = new URL('./migrations/', import.meta.url);
  const local = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  if (migrations.length !== count || (count === 5 && !local[4]?.endsWith('_add_narrative_graph')))
    throw new CheckError('El historial de migraciones no corresponde a la fase solicitada.');
  migrations.forEach(({ name, checksum, applied }, i) => {
    if (!applied || name !== local[i])
      throw new CheckError('Migración ausente, incompleta o inesperada.');
    const sql = readFileSync(new URL(name + '/migration.sql', root));
    if (createHash('sha256').update(sql).digest('hex') !== checksum)
      throw new CheckError('Checksum diferente en ' + name);
  });
}

async function inspect(client: Client, mode: Mode, database: string, reference?: unknown) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL TIME ZONE 'UTC'");
  const {
    rows: [identity],
  } = await client.query<{
    database: string;
    username: string;
    oid: number;
    owner: string;
    server: string;
    port: number;
    schema: string;
    postgres: string;
    capturedAt: Date;
  }>(`SELECT current_database() AS database, current_user AS username, current_schema() AS schema,
            host(inet_server_addr()) AS server, inet_server_port() AS port,
            current_setting('server_version') AS postgres, transaction_timestamp() AS "capturedAt",
            oid, pg_get_userbyid(datdba) AS owner
       FROM pg_catalog.pg_database WHERE datname = current_database()`);
  if (
    identity.database !== database ||
    !identity.oid ||
    !identity.owner ||
    identity.username !== process.env['POSTGRES_USER'] ||
    !['127.0.0.1', '::1'].includes(identity.server) ||
    identity.port !== Number(process.env['POSTGRES_PORT']) ||
    identity.schema !== 'public'
  )
    throw new CheckError('La identidad PostgreSQL no coincide con el destino local.');

  const { rows: migrations } = await client.query<Migration>(
    `SELECT migration_name AS name, checksum, finished_at IS NOT NULL AS applied
       FROM public._prisma_migrations WHERE rolled_back_at IS NULL ORDER BY migration_name`,
  );
  verifyMigrations(mode, migrations);

  const { rows: fields } = await client.query<{ name: string; columns: string[] }>(
    `SELECT table_name AS name, array_agg(column_name::text ORDER BY ordinal_position) AS columns
       FROM information_schema.columns WHERE table_schema = 'public' AND table_name <> '_prisma_migrations'
       GROUP BY table_name`,
  );
  const columns = new Map(fields.map(({ name, columns }) => [name, columns]));
  if (mode === 'pre') {
    const objects = await client.query(
      `SELECT 1 FROM pg_catalog.pg_proc
         WHERE pronamespace = 'public'::regnamespace AND proname = 'reject_campaign_decisions_mutation'
       UNION ALL SELECT 1 FROM pg_catalog.pg_class
         WHERE relnamespace = 'public'::regnamespace AND starts_with(relname, 'campaign_decisions')
       UNION ALL SELECT 1 FROM pg_catalog.pg_constraint
         WHERE connamespace = 'public'::regnamespace AND
           (conname = 'campaign_runs_narrative_pair_check' OR starts_with(conname, 'campaign_decisions'))
       UNION ALL SELECT 1 FROM pg_catalog.pg_trigger t
         JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
         WHERE c.relnamespace = 'public'::regnamespace AND t.tgname = 'campaign_decisions_append_only'`,
    );
    if (objects.rows.length) throw new CheckError('Ya existen objetos narrativos de C2.');
  }

  const data: Snapshot['data'] = {};
  // Los identificadores proceden exclusivamente de la lista cerrada de tablas y PK.
  for (const table of mode === 'pre' ? c1Tables : c2Tables) {
    const { rows } = await client.query<{ data: Row }>(
      `SELECT to_jsonb(t) AS data FROM public.${table} AS t ORDER BY t.${primaryKey(table)}`,
    );
    data[table] = rows.map((row) => row.data);
  }

  // Solo la consulta SQL permite distinguir la ausencia de estado de un valor JSON null.
  let emptyNarrative: boolean | undefined;
  if (mode === 'post') {
    const populated = await client.query(
      `SELECT 1 FROM public.campaign_runs
        WHERE current_node_id IS NOT NULL OR narrative_state IS NOT NULL LIMIT 1`,
    );
    emptyNarrative = populated.rows.length === 0;
  }
  const { rows: activity } = await client.query<Row>(
    `SELECT p.user_id AS "userId", p.id AS "partyId", r.id AS "adventureRunId",
            r.adventure_id AS "adventureId", r.content_version AS "contentVersion",
            r.status AS "runStatus", c.id AS "lastCombatId", c.status AS "combatStatus",
            c.encounter_id AS "encounterId", c.encounter_index AS "encounterIndex",
            c.version, c.snapshot->>'phase' AS phase
       FROM public.parties p
       LEFT JOIN public.adventure_runs r ON r.party_id = p.id AND r.status = 'ACTIVE'
       LEFT JOIN LATERAL (
         SELECT * FROM public.combats WHERE adventure_run_id = r.id
         ORDER BY encounter_index DESC LIMIT 1
       ) c ON true
       WHERE p.campaign_run_id IS NULL ORDER BY p.id`,
  );
  await client.query('COMMIT');
  return {
    identity,
    ...buildManifest(mode, { migrations, columns, data, activity, emptyNarrative }, reference),
  };
}

async function run() {
  const [mode, database, reference, ...extra] = process.argv.slice(2);
  if (
    (mode !== 'pre' && mode !== 'post' && mode !== 'full') ||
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
  const saved = reference ? parseIntegrityReference(readFileSync(reference, 'utf8')) : undefined;
  const client = new Client({
    connectionString: getDatabaseUrl(),
    connectionTimeoutMillis: 5000,
    options: '-c default_transaction_read_only=on',
  });
  try {
    await client.connect();
    const report = await inspect(client, mode, database, saved);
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
