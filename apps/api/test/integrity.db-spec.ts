import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { assertLocalDevelopment, getDatabaseUrl } from '../src/database/database-config.js';

let db: Client;
const userId = randomUUID();
const ids = {
  parties: randomUUID(),
  characters: randomUUID(),
  adventure_runs: randomUUID(),
  combats: randomUUID(),
};

const insertUser = 'INSERT INTO users (id, username, updated_at) VALUES ($1, $2, now())';
const insertParty = `INSERT INTO parties (id, user_id, name, updated_at)
  VALUES ($1, $2, 'Test Party', now())`;
const insertCharacter = `INSERT INTO characters (
    id, party_id, is_protagonist, party_slot, companion_id, name, class_id,
    strength, dexterity, constitution, intelligence, wisdom, charisma, max_hp, updated_at
  ) VALUES ($1, $2, $3, $4, $5, 'Hero', 'fighter', 10, 10, 10, 10, 10, 10, 10, now())`;
const insertRun = `INSERT INTO adventure_runs (id, party_id, status, adventure_id, content_version)
  VALUES ($1, $2, $3, 'test', '1')`;
const insertCombat = `INSERT INTO combats (
    id, adventure_run_id, status, encounter_index, encounter_id, snapshot, updated_at
  ) VALUES ($1, $2, $3, $4, 'test', $5, now())`;
const snapshot = { schemaVersion: 1, participants: [{ id: 'hero', hp: 7 }], finished: false };
const completedRun = randomUUID();
const grants = {
  schemaVersion: 1,
  entries: [{ characterId: ids.characters, characterName: 'Hero', xp: 100 }],
};
const insertReward = `INSERT INTO adventure_rewards (adventure_run_id, gold, experience_grants)
  VALUES ($1, $2, $3) RETURNING adventure_run_id, gold, experience_grants, granted_at`;
const rewardForeignKey = 'adventure_rewards_adventure_run_id_fkey';

beforeAll(async () => {
  assertLocalDevelopment();
  db = new Client({ connectionString: getDatabaseUrl() });
  await db.connect();
  await db.query('BEGIN');
  await db.query(insertUser, [userId, userId]);
  await db.query(insertParty, [ids.parties, userId]);
  await db.query(insertCharacter, [ids.characters, ids.parties, true, 0, null]);
  await db.query(insertCharacter, [randomUUID(), ids.parties, false, 1, 'lyra']);
  await db.query(insertRun, [ids.adventure_runs, ids.parties, 'ACTIVE']);
  await db.query(insertCombat, [ids.combats, ids.adventure_runs, 'ACTIVE', 0, snapshot]);
  // Sin combates asociados para que solo el recibo pueda impedir el borrado.
  await db.query(insertRun, [completedRun, ids.parties, 'COMPLETED']);
});

beforeEach(async () => {
  await db.query('SAVEPOINT test_case');
  return async () => {
    await db.query('ROLLBACK TO SAVEPOINT test_case');
    await db.query('RELEASE SAVEPOINT test_case');
  };
});

afterAll(async () => {
  if (!db) return;
  try {
    await db.query('ROLLBACK');
  } finally {
    await db.end();
  }
});

const duplicates: [constraint: string, sql: string, values: unknown[]][] = [
  ['users_username_key', insertUser, [randomUUID(), userId]],
  ['parties_user_id_key', insertParty, [randomUUID(), userId]],
  [
    'characters_one_protagonist_per_party',
    insertCharacter,
    [randomUUID(), ids.parties, true, null, null],
  ],
  [
    'characters_party_id_party_slot_key',
    insertCharacter,
    [randomUUID(), ids.parties, false, 0, null],
  ],
  [
    'characters_party_id_companion_id_key',
    insertCharacter,
    [randomUUID(), ids.parties, false, null, 'lyra'],
  ],
  ['adventure_runs_one_active_per_party', insertRun, [randomUUID(), ids.parties, 'ACTIVE']],
  [
    'combats_one_active_per_adventure',
    insertCombat,
    [randomUUID(), ids.adventure_runs, 'ACTIVE', 1, snapshot],
  ],
  [
    'combats_adventure_run_id_encounter_index_key',
    insertCombat,
    [randomUUID(), ids.adventure_runs, 'VICTORY', 0, snapshot],
  ],
];

it.each(duplicates)('enforces %s', async (constraint, sql, values) => {
  await expect(db.query(sql, values)).rejects.toMatchObject({ code: '23505', constraint });
});

it('rejects a companion ID on the protagonist', async () => {
  const sql = "UPDATE characters SET companion_id = 'aldren' WHERE id = $1";
  await expect(db.query(sql, [ids.characters])).rejects.toMatchObject({
    code: '23514',
    constraint: 'characters_protagonist_companion_check',
  });
});

it.each([
  ['parties', 'gold', -1],
  ['characters', 'party_slot', -1],
  ['characters', 'level', 0],
  ['characters', 'level', 21],
  ['characters', 'experience', -1],
  ['characters', 'max_hp', 0],
  ['characters', 'strength', 0],
  ['characters', 'dexterity', 0],
  ['characters', 'constitution', 0],
  ['characters', 'intelligence', 0],
  ['characters', 'wisdom', 0],
  ['characters', 'charisma', 0],
  ['combats', 'encounter_index', -1],
  ['combats', 'version', -1],
] as const)('rejects %s.%s = %i', async (table, column, value) => {
  const sql = `UPDATE ${table} SET ${column} = $1 WHERE id = $2`;
  await expect(db.query(sql, [value, ids[table]])).rejects.toMatchObject({
    code: '23514',
    constraint: `${table}_${column}_check`,
  });
});

it.each([
  ['parties', 'user_id'],
  ['characters', 'party_id'],
  ['adventure_runs', 'party_id'],
  ['combats', 'adventure_run_id'],
] as const)('rejects missing parent for %s.%s', async (table, column) => {
  const sql = `UPDATE ${table} SET ${column} = gen_random_uuid() WHERE id = $1`;
  await expect(db.query(sql, [ids[table]])).rejects.toMatchObject({
    code: '23503',
    constraint: `${table}_${column}_fkey`,
  });
});

it('allows multiple reserves with null slots and null companion IDs', async () => {
  await db.query(insertCharacter, [randomUUID(), ids.parties, false, null, null]);
  await db.query(insertCharacter, [randomUUID(), ids.parties, false, null, null]);
});

it('allows another party with its own protagonist and the same companion and slots', async () => {
  const otherUser = randomUUID();
  const otherParty = randomUUID();
  await db.query(insertUser, [otherUser, otherUser]);
  await db.query(insertParty, [otherParty, otherUser]);
  await db.query(insertCharacter, [randomUUID(), otherParty, true, 0, null]);
  await db.query(insertCharacter, [randomUUID(), otherParty, false, 1, 'lyra']);
});

it('allows multiple finished adventures alongside the active one', async () => {
  await db.query(insertRun, [randomUUID(), ids.parties, 'COMPLETED']);
  await db.query(insertRun, [randomUUID(), ids.parties, 'COMPLETED']);
});

it('allows multiple finished combats alongside the active one', async () => {
  await db.query(insertCombat, [randomUUID(), ids.adventure_runs, 'VICTORY', 1, snapshot]);
  await db.query(insertCombat, [randomUUID(), ids.adventure_runs, 'VICTORY', 2, snapshot]);
});

it('preserves the JSONB structure independently of the initial version', async () => {
  const { rows } = await db.query<{ snapshot: unknown; version: number }>(
    'SELECT snapshot, version FROM combats WHERE id = $1',
    [ids.combats],
  );
  expect(rows).toEqual([{ snapshot, version: 0 }]);
});

it('uses the run ID as the only primary key column and a restrictive foreign key', async () => {
  const { rows } = await db.query(`
    SELECT c.contype AS kind, c.conname AS name, a.attname AS column_name,
           CASE WHEN c.contype = 'f' THEN c.confdeltype END AS delete_action
    FROM pg_constraint c
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND c.conkey = ARRAY[a.attnum]
    WHERE c.conrelid = 'adventure_rewards'::regclass AND c.contype IN ('p', 'f')
    ORDER BY c.contype
  `);
  expect(rows).toEqual([
    { kind: 'f', name: rewardForeignKey, column_name: 'adventure_run_id', delete_action: 'r' },
    {
      kind: 'p',
      name: 'adventure_rewards_pkey',
      column_name: 'adventure_run_id',
      delete_action: null,
    },
  ]);
});

it('preserves a JSONB reward object, supplies the grant date and rejects a second receipt', async () => {
  const { rows } = await db.query(insertReward, [completedRun, 0, grants]);
  expect(rows).toEqual([
    {
      adventure_run_id: completedRun,
      gold: 0,
      experience_grants: grants,
      granted_at: expect.any(Date),
    },
  ]);
  await expect(db.query(insertReward, [completedRun, 25, grants])).rejects.toMatchObject({
    code: '23505',
    constraint: 'adventure_rewards_pkey',
  });
});

it('rejects a receipt without an existing run', async () => {
  await expect(db.query(insertReward, [randomUUID(), 25, grants])).rejects.toMatchObject({
    code: '23503',
    constraint: rewardForeignKey,
  });
});

it('prevents deletion of the run referenced by a receipt', async () => {
  await db.query(insertReward, [completedRun, 25, grants]);
  await expect(
    db.query('DELETE FROM adventure_runs WHERE id = $1', [completedRun]),
  ).rejects.toMatchObject({
    code: '23503',
    constraint: rewardForeignKey,
  });
});

it('rejects negative reward gold', async () => {
  await expect(db.query(insertReward, [completedRun, -1, grants])).rejects.toMatchObject({
    code: '23514',
    constraint: 'adventure_rewards_gold_check',
  });
});

it.each(['null', '[]', '1', 'true', JSON.stringify(JSON.stringify(grants))])(
  'rejects non-object JSONB experience grants (%s)',
  async (document) => {
    await expect(db.query(insertReward, [completedRun, 25, document])).rejects.toMatchObject({
      code: '23514',
      constraint: 'adventure_rewards_experience_grants_check',
    });
  },
);

it.each(['adventure_run_id', 'gold', 'experience_grants', 'granted_at'])(
  'requires adventure_rewards.%s',
  async (column) => {
    await db.query(insertReward, [completedRun, 25, grants]);
    const sql = `UPDATE adventure_rewards SET ${column} = NULL WHERE adventure_run_id = $1`;
    await expect(db.query(sql, [completedRun])).rejects.toMatchObject({ code: '23502', column });
  },
);
