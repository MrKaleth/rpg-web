import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
  ['parties_one_classic_per_user', insertParty, [randomUUID(), userId]],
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

describe('campaign persistence', () => {
  const campaign = randomUUID();
  const group = randomUUID();
  const key = randomUUID();
  const origin = new Date('2026-01-02T03:04:05.123Z');
  const later = new Date(origin.getTime() + 1);
  const earlier = new Date(origin.getTime() - 1);
  const campaignFk = 'parties_campaign_run_id_user_id_fkey';
  const insertCampaign = `INSERT INTO campaign_runs (
    id, user_id, campaign_id, content_version, ruleset_version, progression_mode,
    creation_key, creation_fingerprint, created_at, updated_at
  ) VALUES ($1, $2, 'last-bell', '1.0.0', 'xp-v1', 'XP', $3, repeat('a',64), $4, $4)`;
  const linkParty = `INSERT INTO parties (id, user_id, campaign_run_id, name, updated_at)
    VALUES ($1, $2, $3, 'Campaign', now())`;
  const addHero = `INSERT INTO characters (
    party_id, is_protagonist, protagonist_ordinal, party_slot, companion_id, name, class_id,
    strength, dexterity, constitution, intelligence, wisdom, charisma, max_hp, updated_at
  ) VALUES ($1, $2, $3, $4, $5, 'Hero', 'fighter', 16, 12, 14, 10, 13, 8, 12, now())`;

  beforeEach(async () => {
    await db.query(insertCampaign, [campaign, userId, key, origin]);
    await db.query(linkParty, [group, userId, campaign]);
    await db.query(addHero, [group, true, 1, 0, null]);
  });

  it('coexists with the original classic party and another save with the same hero name', async () => {
    const second = randomUUID();
    const party = randomUUID();
    await db.query(insertCampaign, [second, userId, randomUUID(), origin]);
    await db.query(linkParty, [party, userId, second]);
    await db.query(addHero, [party, true, 1, 0, null]);
    const { rows } = await db.query(
      `SELECT p.campaign_run_id, c.protagonist_ordinal, c.party_slot FROM parties p
       JOIN characters c ON c.party_id=p.id
       WHERE p.user_id=$1 AND c.is_protagonist ORDER BY p.campaign_run_id NULLS FIRST`,
      [userId],
    );
    expect(rows).toEqual([
      { campaign_run_id: null, protagonist_ordinal: null, party_slot: 0 },
      ...[campaign, second].sort().map((id) => ({
        campaign_run_id: id,
        protagonist_ordinal: 1,
        party_slot: 0,
      })),
    ]);
  });

  it('scopes the unique creation key to its owner', async () => {
    const other = randomUUID();
    await db.query(insertUser, [other, other]);
    await db.query(insertCampaign, [randomUUID(), other, key, origin]);
    await expect(
      db.query(insertCampaign, [randomUUID(), userId, key, origin]),
    ).rejects.toMatchObject({
      code: '23505',
      constraint: 'campaign_runs_user_creation_key_key',
    });
  });

  it('rejects a second party for one campaign', async () => {
    await expect(db.query(linkParty, [randomUUID(), userId, campaign])).rejects.toMatchObject({
      code: '23505',
      constraint: expect.stringMatching(/^parties_campaign_run_id(_user_id)?_key$/),
    });
  });

  it('rejects a cross-owner party even when the campaign has no group yet', async () => {
    const other = randomUUID();
    const unlinked = randomUUID();
    await db.query(insertUser, [other, other]);
    await db.query(insertCampaign, [unlinked, other, randomUUID(), origin]);
    await expect(db.query(linkParty, [randomUUID(), userId, unlinked])).rejects.toMatchObject({
      code: '23503',
      constraint: campaignFk,
    });
  });

  it('restricts deletion of the campaign owner without requiring a classic party', async () => {
    const other = randomUUID();
    await db.query(insertUser, [other, other]);
    await db.query(insertCampaign, [randomUUID(), other, randomUUID(), origin]);
    await expect(db.query('DELETE FROM users WHERE id=$1', [other])).rejects.toMatchObject({
      code: '23503',
      constraint: 'campaign_runs_user_id_fkey',
    });
  });

  it.each([
    'DELETE FROM campaign_runs WHERE id=$1',
    'UPDATE campaign_runs SET id=gen_random_uuid() WHERE id=$1',
  ])('restricts changes to the linked campaign (%s)', async (sql) => {
    await expect(db.query(sql, [campaign])).rejects.toMatchObject({
      code: '23503',
      constraint: campaignFk,
    });
  });

  it('has a single composite campaign FK with MATCH SIMPLE and both RESTRICT actions', async () => {
    const { rows } = await db.query(`
      SELECT conname, confmatchtype, confdeltype, confupdtype, pg_get_constraintdef(oid) AS ddl
      FROM pg_constraint WHERE conrelid='parties'::regclass
      AND confrelid='campaign_runs'::regclass AND contype='f'
    `);
    expect(rows).toEqual([
      {
        conname: campaignFk,
        confmatchtype: 's',
        confdeltype: 'r',
        confupdtype: 'r',
        ddl: expect.stringContaining(
          'FOREIGN KEY (campaign_run_id, user_id) REFERENCES campaign_runs(id, user_id)',
        ),
      },
    ]);
  });

  it('keeps individual campaign uniqueness and the partial classic and listing indexes', async () => {
    const { rows } = await db.query<{ indexname: string; indexdef: string }>(`
      SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = current_schema()
      AND tablename IN ('parties','campaign_runs')
    `);
    const indexes = new Map(rows.map(({ indexname, indexdef }) => [indexname, indexdef]));
    expect(indexes.has('parties_user_id_key')).toBe(false);
    expect(indexes.get('parties_one_classic_per_user')).toMatch(
      /UNIQUE INDEX .*\(user_id\) WHERE \(campaign_run_id IS NULL\)$/,
    );
    expect(indexes.get('parties_campaign_run_id_key')).toMatch(
      /UNIQUE INDEX .*\(campaign_run_id\)$/,
    );
    expect(indexes.get('campaign_runs_user_id_created_at_id_idx')).toContain(
      '(user_id, created_at DESC, id DESC)',
    );
  });

  it('rejects classic gold on a campaign party', async () => {
    await expect(db.query('UPDATE parties SET gold=1 WHERE id=$1', [group])).rejects.toMatchObject({
      code: '23514',
      constraint: 'parties_campaign_gold_check',
    });
  });

  it('uses the same millisecond at creation and permits a later update', async () => {
    const { rows } = await db.query(
      'SELECT status, outcome, version, ended_at, created_at, updated_at FROM campaign_runs WHERE id=$1',
      [campaign],
    );
    expect(rows).toEqual([
      {
        status: 'ACTIVE',
        outcome: null,
        version: 0,
        ended_at: null,
        created_at: origin,
        updated_at: origin,
      },
    ]);
    const next = await db.query(
      'UPDATE campaign_runs SET updated_at=$2 WHERE id=$1 RETURNING created_at, updated_at',
      [campaign, later],
    );
    expect(next.rows).toEqual([{ created_at: origin, updated_at: later }]);
  });

  it.each([
    ['version', -1],
    ['progression_mode', 'MILESTONES'],
    ['updated_at', earlier],
    ...['', ' \t\r\n'].flatMap((value) =>
      ['campaign_id', 'content_version', 'ruleset_version'].map(
        (column) => [column, value] as const,
      ),
    ),
    ...['a'.repeat(63), 'a'.repeat(65), 'F'.repeat(64), 'g'.repeat(64), 'a'.repeat(64) + '\n'].map(
      (value) => ['creation_fingerprint', value] as const,
    ),
  ] as const)('rejects invalid campaign_runs.%s (%j)', async (column, value) => {
    const sql = `UPDATE campaign_runs SET ${column}=$2 WHERE id=$1`;
    await expect(db.query(sql, [campaign, value])).rejects.toMatchObject({
      code: '23514',
      constraint: `campaign_runs_${column}_check`,
    });
  });

  const setStatus = 'UPDATE campaign_runs SET status=$2,outcome=$3,ended_at=$4 WHERE id=$1';
  it.each([
    ['ACTIVE', 'victory', null],
    ['ACTIVE', null, later],
    ['SUCCESSION_PENDING', 'victory', null],
    ['SUCCESSION_PENDING', null, later],
    ['ENDED', null, later],
    ['ENDED', '', later],
    ['ENDED', '   ', later],
    ['ENDED', ' \t\r\n', later],
    ['ENDED', 'victory', null],
    ['ENDED', 'victory', earlier],
  ] as const)('rejects inconsistent %s, outcome %j and end %j', async (status, outcome, end) => {
    await expect(db.query(setStatus, [campaign, status, outcome, end])).rejects.toMatchObject({
      code: '23514',
      constraint: 'campaign_runs_status_check',
    });
  });

  it('accepts an ending exactly at or after creation', async () => {
    for (const end of [origin, later]) {
      const { rowCount } = await db.query(setStatus, [campaign, 'ENDED', 'victory', end]);
      expect(rowCount).toBe(1);
    }
  });

  it.each([
    [false, 0, null, null, 'protagonist_ordinal'],
    [false, 2, null, 'lyra', 'ordinal_companion'],
    [false, 2, 1, null, 'ordinal_historical_slot'],
    [true, 2, null, null, 'ordinal_current_slot'],
    [true, 2, 1, null, 'ordinal_current_slot'],
  ] as const)(
    'rejects protagonist=%s ordinal=%i slot=%j companion=%j',
    async (current, ordinal, slot, companion, reason) => {
      await expect(
        db.query(addHero, [group, current, ordinal, slot, companion]),
      ).rejects.toMatchObject({
        code: '23514',
        constraint: `characters_${reason}_check`,
      });
    },
  );

  it('keeps the ordinal unique across current and former protagonists', async () => {
    await expect(db.query(addHero, [group, false, 1, null, null])).rejects.toMatchObject({
      code: '23505',
      constraint: 'characters_party_id_protagonist_ordinal_key',
    });
  });

  it('represents a pending succession with no current heroes and keeps the previous ordinal', async () => {
    await db.query('UPDATE characters SET is_protagonist=false,party_slot=NULL WHERE party_id=$1', [
      group,
    ]);
    await db.query(setStatus, [campaign, 'SUCCESSION_PENDING', null, null]);
    const roster = `SELECT is_protagonist, protagonist_ordinal, party_slot FROM characters
      WHERE party_id=$1 ORDER BY protagonist_ordinal`;
    const history = { is_protagonist: false, protagonist_ordinal: 1, party_slot: null };
    expect((await db.query(roster, [group])).rows).toEqual([history]);
    await db.query(addHero, [group, true, 2, 0, null]);
    await db.query(setStatus, [campaign, 'ACTIVE', null, null]);
    expect((await db.query(roster, [group])).rows).toEqual([
      history,
      { is_protagonist: true, protagonist_ordinal: 2, party_slot: 0 },
    ]);
    await db.query(addHero, [group, false, null, 1, 'lyra']);
    await db.query(addHero, [group, false, null, null, 'aldren']);
  });
});
