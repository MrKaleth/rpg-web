import { randomUUID } from 'node:crypto';
import { Client, DatabaseError } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import { assertLocalDevelopment, getDatabaseUrl } from '../src/database/database-config.js';

const userId = randomUUID();
const otherId = randomUUID();
const runId = randomUUID();
const otherRun = randomUUID();
const state = '{"schemaVersion":1,"variables":{}}';
const max = 2147483647;
let db: Client;

beforeAll(async () => {
  assertLocalDevelopment();
  const expected = process.env['POSTGRES_DB'];
  if (!expected || expected === 'rpg_web') throw new Error('Temporary database required');
  db = new Client({ connectionString: getDatabaseUrl() });
  await db.connect();
  const { rows } = await db.query('SELECT current_database() AS name, current_schema() AS schema');
  expect(rows).toEqual([{ name: expected, schema: 'public' }]);
});

afterAll(async () => {
  await db?.end();
});

// Los recibos solo viven en la transacción de su caso. El trigger permanece activo.
beforeEach(async () => {
  await db.query('BEGIN');
  await db.query(
    `INSERT INTO users (id, username, updated_at)
     VALUES ($1, $1::uuid::text, now()), ($2, $2::uuid::text, now())`,
    [userId, otherId],
  );
  await db.query(
    `INSERT INTO campaign_runs (id, user_id, campaign_id, content_version, ruleset_version,
       progression_mode, creation_key, creation_fingerprint, updated_at)
     SELECT r.id, r.owner, 'last-bell', '1.1.0', 'xp-v1', 'XP', gen_random_uuid(), repeat('a',64), now()
       FROM (VALUES ($1::uuid, $2::uuid), ($3::uuid, $4::uuid)) r(id, owner)`,
    [runId, userId, otherRun, otherId],
  );
});

afterEach(async () => {
  await db.query('ROLLBACK');
});

// Comprobar el error nativo sin incluir la fila ni sus claves en los diagnósticos.
async function violation(operation: () => Promise<unknown>, constraint: string, code = '23514') {
  await db.query('SAVEPOINT negative_case');
  try {
    await operation();
  } catch (error) {
    if (!(error instanceof DatabaseError)) throw error;
    await db.query('ROLLBACK TO negative_case');
    expect({ code: error.code, constraint: error.constraint }).toEqual({ code, constraint });
    return;
  }
  throw new Error('Expected violation of ' + constraint);
}

function pair(node: string | null, json: string | null) {
  return db.query(
    'UPDATE campaign_runs SET current_node_id = $1, narrative_state = $2::jsonb WHERE id = $3',
    [node, json, runId],
  );
}

it('allows SQL NULL together and the integer JSONB version, without encoding the catalog in SQL', async () => {
  for (const id of ['a', 'a'.repeat(64)]) expect((await pair(id, state)).rowCount).toBe(1);
  expect((await pair(null, null)).rowCount).toBe(1);
});

it.each([
  ['only node', 'flood', null],
  ['only state', null, state],
  ['JSON null instead of SQL NULL', null, 'null'],
  ['JSON null with node', 'flood', 'null'],
  ['empty object', 'flood', '{}'],
  ['array', 'flood', '[]'],
  ['missing version', 'flood', '{"variables":{}}'],
  ['missing variables', 'flood', '{"schemaVersion":1}'],
  ['quoted version', 'flood', '{"schemaVersion":"1","variables":{}}'],
  ['different version', 'flood', '{"schemaVersion":2,"variables":{}}'],
  ['boolean version', 'flood', '{"schemaVersion":true,"variables":{}}'],
  ['null version', 'flood', '{"schemaVersion":null,"variables":{}}'],
  ['null variables', 'flood', '{"schemaVersion":1,"variables":null}'],
  ['array variables', 'flood', '{"schemaVersion":1,"variables":[]}'],
  ['invalid ID', 'Bad-id', state],
  ['prototype key', 'prototype', state],
  ['constructor key', 'constructor', state],
  ['empty ID', '', state],
  ['long ID', 'a'.repeat(65), state],
])('rejects invalid physical pairs: %s', async (_label, node, json) => {
  await violation(() => pair(node, json), 'campaign_runs_narrative_pair_check');
});

it.each(['1.0', '1.00'])('rejects the preserved JSONB numeric scale %s', async (literal) => {
  // Literales SQL fijos. Ninguna conversión a Number ni serialización de JavaScript.
  const raw =
    literal === '1.0'
      ? `'{"schemaVersion":1.0,"variables":{}}'::jsonb`
      : `'{"schemaVersion":1.00,"variables":{}}'::jsonb`;
  expect((await db.query(`SELECT ${raw}->>'schemaVersion' AS value`)).rows).toEqual([
    { value: literal },
  ]);
  await violation(
    () =>
      db.query(
        `UPDATE campaign_runs SET current_node_id = 'flood', narrative_state = ${raw} WHERE id = $1`,
        [runId],
      ),
    'campaign_runs_narrative_pair_check',
  );
});

function receipt() {
  return {
    id: randomUUID(),
    runId,
    userId,
    contentVersion: '1.1.0',
    from: 'flood',
    choice: 'approach-sluice',
    to: 'sluice',
    before: 0,
    after: 1,
    key: randomUUID(),
    fingerprint: 'a'.repeat(64),
  };
}

function insert(changes: Partial<ReturnType<typeof receipt>> = {}) {
  const row = { ...receipt(), ...changes };
  return db.query(
    `INSERT INTO campaign_decisions (id, campaign_run_id, user_id, content_version, from_node_id,
       choice_id, to_node_id, version_before, version_after, request_key, request_fingerprint, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())`,
    [
      row.id,
      row.runId,
      row.userId,
      row.contentVersion,
      row.from,
      row.choice,
      row.to,
      row.before,
      row.after,
      row.key,
      row.fingerprint,
    ],
  );
}

it('observes native 22003 on an overflowing INT4 expression', async () => {
  await expect(db.query('SELECT $1::integer + 1', [max])).rejects.toMatchObject({ code: '22003' });
});

it('allows the last INT4 step, historic content and both ID boundaries', async () => {
  const result = await insert({
    from: 'a',
    choice: 'a'.repeat(64),
    to: 'b'.repeat(64),
    contentVersion: '1.0.0',
    before: max - 1,
    after: max,
  });
  expect(result.rowCount).toBe(1);
});

it.each([
  ['from_node_id', 'from'],
  ['choice_id', 'choice'],
  ['to_node_id', 'to'],
])('enforces the complete editorial pattern on %s', async (column, field) => {
  for (const value of [
    '',
    'a'.repeat(65),
    'Bad',
    '0a',
    'a_b',
    'a--b',
    'a-',
    'ní',
    'prototype',
    'constructor',
  ]) {
    await violation(() => insert({ [field]: value }), 'campaign_decisions_' + column + '_check');
  }
});

it.each([
  { check: 'content_version', values: { contentVersion: '' } },
  { check: 'content_version', values: { contentVersion: ' \t\r\n ' } },
  { check: 'distinct_nodes', values: { to: 'flood' } },
  { check: 'request_fingerprint', values: { fingerprint: 'A'.repeat(64) } },
  { check: 'request_fingerprint', values: { fingerprint: 'g'.repeat(64) } },
  { check: 'request_fingerprint', values: { fingerprint: 'a'.repeat(63) } },
  { check: 'request_fingerprint', values: { fingerprint: 'a'.repeat(65) } },
  { check: 'version_before', values: { before: -1 } },
  { check: 'version_before', values: { before: -2147483648 } },
  { check: 'version_before', values: { before: max, after: max } },
  { check: 'version_after', values: { after: 0 } },
  { check: 'version_after', values: { after: -1 } },
  { check: 'version_step', values: { after: 2 } },
])('checks $check independently (case %#)', async ({ check, values }) => {
  await violation(() => insert(values), 'campaign_decisions_' + check + '_check');
});

it('binds a receipt to both run and owner', async () => {
  await violation(
    () => insert({ userId: otherId }),
    'campaign_decisions_campaign_run_id_user_id_fkey',
    '23503',
  );
  expect((await insert()).rowCount).toBe(1);
});

it('distinguishes all three immediate unique indexes and permits key reuse across users', async () => {
  const row = receipt();
  await insert(row);
  const next = { before: 1, after: 2 };
  await violation(() => insert({ ...next, id: row.id }), 'campaign_decisions_pkey', '23505');
  await violation(
    () => insert({ ...next, key: row.key }),
    'campaign_decisions_user_request_key_key',
    '23505',
  );
  await violation(() => insert(), 'campaign_decisions_run_version_after_key', '23505');
  expect((await insert({ runId: otherRun, userId: otherId, key: row.key })).rowCount).toBe(1);
});

it('keeps the original row after changed and unchanged UPDATE and DELETE', async () => {
  const row = receipt();
  await insert(row);
  const snapshot = () => db.query('SELECT * FROM campaign_decisions WHERE id = $1', [row.id]);
  const before = await snapshot();
  expect(before.rowCount).toBe(1);
  for (const sql of [
    "UPDATE campaign_decisions SET choice_id = 'other' WHERE id = $1",
    'UPDATE campaign_decisions SET choice_id = choice_id WHERE id = $1',
    'DELETE FROM campaign_decisions WHERE id = $1',
  ]) {
    await violation(() => db.query(sql, [row.id]), 'campaign_decisions_append_only');
    expect(JSON.stringify((await snapshot()).rows) === JSON.stringify(before.rows)).toBe(true);
  }
});

it('checks physical types, nullability and absence of pair defaults', async () => {
  const columns = await db.query(`
    SELECT attname, format_type(atttypid, atttypmod) AS type, attnotnull, atthasdef
    FROM pg_attribute WHERE attrelid = 'public.campaign_runs'::regclass
      AND attname IN ('current_node_id','narrative_state') ORDER BY attname`);
  expect(columns.rows).toEqual([
    { attname: 'current_node_id', type: 'text', attnotnull: false, atthasdef: false },
    { attname: 'narrative_state', type: 'jsonb', attnotnull: false, atthasdef: false },
  ]);
  const receiptColumns = await db.query<{ name: string; type: string; required: boolean }>(`
    SELECT attname AS name, format_type(atttypid, atttypmod) AS type, attnotnull AS required
    FROM pg_attribute WHERE attrelid = 'public.campaign_decisions'::regclass
      AND attnum > 0 AND NOT attisdropped`);
  expect(receiptColumns.rows.every(({ required }) => required)).toBe(true);
  expect(Object.fromEntries(receiptColumns.rows.map(({ name, type }) => [name, type]))).toEqual({
    id: 'uuid',
    campaign_run_id: 'uuid',
    user_id: 'uuid',
    content_version: 'text',
    from_node_id: 'text',
    choice_id: 'text',
    to_node_id: 'text',
    version_before: 'integer',
    version_after: 'integer',
    request_key: 'uuid',
    request_fingerprint: 'text',
    created_at: 'timestamp(3) with time zone',
  });
});

it('checks the composite FK, immediate index keys and casts before version arithmetic', async () => {
  const fk = await db.query(`
    SELECT conname, confmatchtype, confdeltype, confupdtype, convalidated,
           pg_get_constraintdef(oid) AS definition
    FROM pg_constraint WHERE conrelid = 'public.campaign_decisions'::regclass AND contype = 'f'`);
  expect(fk.rows).toEqual([
    {
      conname: 'campaign_decisions_campaign_run_id_user_id_fkey',
      confmatchtype: 's',
      confdeltype: 'r',
      confupdtype: 'r',
      convalidated: true,
      definition: expect.stringContaining(
        'FOREIGN KEY (campaign_run_id, user_id) REFERENCES campaign_runs(id, user_id)',
      ),
    },
  ]);
  const indexes = await db.query(`
    SELECT indexrelid::regclass::text AS name,
      indisunique AND indisvalid AND indimmediate AND indpred IS NULL AS immediate,
      ARRAY(SELECT pg_get_indexdef(indexrelid, n, true) FROM generate_series(1, indnkeyatts) n) AS columns
    FROM pg_index WHERE indrelid = 'public.campaign_decisions'::regclass ORDER BY name`);
  expect(indexes.rows).toEqual([
    { name: 'campaign_decisions_pkey', immediate: true, columns: ['id'] },
    {
      name: 'campaign_decisions_run_version_after_key',
      immediate: true,
      columns: ['campaign_run_id', 'version_after'],
    },
    {
      name: 'campaign_decisions_user_request_key_key',
      immediate: true,
      columns: ['user_id', 'request_key'],
    },
  ]);
  const step = await db.query(`
    SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint
    WHERE conrelid = 'public.campaign_decisions'::regclass AND convalidated
      AND conname = 'campaign_decisions_version_step_check'`);
  expect(step.rows[0].definition).toMatch(/version_before\)?::bigint\s*\+/);
  expect(step.rows[0].definition).toMatch(/version_after\)?::bigint/);
});

it('uses an enabled BEFORE row trigger for UPDATE and DELETE only', async () => {
  const { rows } = await db.query(`
    SELECT tgname, tgenabled, tgtype, pg_get_triggerdef(oid) AS definition
    FROM pg_trigger WHERE tgrelid = 'public.campaign_decisions'::regclass AND NOT tgisinternal`);
  // tgtype = ROW (1) | BEFORE (2) | DELETE (8) | UPDATE (16). TRUNCATE (32) queda fuera.
  expect(rows).toEqual([
    {
      tgname: 'campaign_decisions_append_only',
      tgenabled: 'O',
      tgtype: 27,
      definition: expect.stringMatching(/BEFORE (DELETE OR UPDATE|UPDATE OR DELETE).*FOR EACH ROW/),
    },
  ]);
});
