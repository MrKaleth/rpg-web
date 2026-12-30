import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { buildManifest, CheckError, type Snapshot } from '../../prisma/integrity-manifest.js';
import { parseIntegrityReference } from '../../prisma/integrity-reference.js';

function fixture(migrated = false): Snapshot {
  const data = {
    users: [{ id: 'owner' }],
    parties: [
      { id: 'classic', user_id: 'owner', campaign_run_id: null },
      { id: 'group', user_id: 'owner', campaign_run_id: 'run' },
    ],
    characters: [{ id: 'hero', party_id: 'group', protagonist_ordinal: 1 }],
    adventure_runs: [{ id: 'attempt', party_id: 'classic' }],
    combats: [{ id: 'combat', snapshot: { phase: 'FINISHED', actors: ['b', 'a'] } }],
    adventure_rewards: [{ adventure_run_id: 'attempt', gold: 10 }],
    campaign_runs: [
      {
        id: 'run',
        user_id: 'owner',
        campaign_id: 'last-bell',
        content_version: '1.0.0',
        version: 0,
        creation_key: 'private-key',
        creation_fingerprint: 'private-fingerprint',
        updated_at: '2026-12-30T00:00:00.123+00:00',
        outcome: null,
        ...(migrated && { current_node_id: null, narrative_state: null }),
      },
    ],
  };
  const columns = new Map(Object.entries(data).map(([name, rows]) => [name, Object.keys(rows[0])]));
  if (migrated) columns.set('campaign_decisions', ['id', 'campaign_run_id']);
  return {
    data: migrated ? { ...data, campaign_decisions: [] } : data,
    columns,
    migrations: Array.from({ length: migrated ? 5 : 4 }, (_, i) => ({
      name: 'migration-' + i,
      checksum: String(i).repeat(64),
      applied: true,
    })),
    activity: [{ partyId: 'classic', adventureRunId: null }],
    emptyNarrative: migrated,
  };
}

const reference = buildManifest('pre', fixture());

it('preserves the historical serialization, all rows and both special column exclusions', () => {
  // Vector independiente, ya ordenado según el protocolo original.
  const tables = {
    users: [{ id: 'owner' }],
    parties: [
      { id: 'classic', user_id: 'owner' },
      { id: 'group', user_id: 'owner' },
    ],
    characters: [{ id: 'hero', party_id: 'group' }],
    adventure_runs: [{ id: 'attempt', party_id: 'classic' }],
    combats: [{ id: 'combat', snapshot: { actors: ['b', 'a'], phase: 'FINISHED' } }],
    adventure_rewards: [{ adventure_run_id: 'attempt', gold: 10 }],
  };
  const sha256 = createHash('sha256').update(JSON.stringify(tables)).digest('hex');
  expect(reference).toMatchObject({
    historical: { sha256, tables: { adventure_rewards: { rows: [{ id: 'attempt' }] } } },
    c1: {
      tables: {
        parties: { columns: ['id', 'user_id', 'campaign_run_id'] },
        characters: { columns: ['id', 'party_id', 'protagonist_ordinal'] },
        campaign_runs: { rows: [{ id: 'run', sha256: expect.stringMatching(/^[a-f0-9]{64}$/) }] },
      },
    },
    campaigns: [{ id: 'run', userId: 'owner', partyId: 'group', characterIds: ['hero'] }],
  });
  expect(JSON.stringify(reference)).not.toContain('private-');
});

it('compares a restored copy and a migrated copy with the same BOM-prefixed reference', () => {
  const saved = parseIntegrityReference(
    '\uFEFF' + JSON.stringify({ ...reference, identity: { database: 'original' } }),
  );
  expect(buildManifest('pre', fixture(), saved)).toStrictEqual(reference);
  const migrated = fixture(true);
  const post = buildManifest('post', migrated, saved);
  if (!('complete' in post) || !post.complete) throw new Error('Missing C2 projection');
  expect(Object.keys(post.complete.tables)).toHaveLength(8);
  expect(buildManifest('full', migrated)).toMatchObject({ complete: post.complete });
  expect(migrated.data.campaign_runs?.[0]).toHaveProperty('narrative_state', null);
});

const changes: [string, (snapshot: Snapshot) => void][] = [
  ['added PK', (s) => s.data.users!.push({ id: 'new' })],
  ['missing PK', (s) => s.data.adventure_rewards!.pop()],
  ['substituted PK', (s) => (s.data.users![0]['id'] = 'another')],
  ['lost campaign', (s) => s.data.campaign_runs!.pop()],
  ['campaign ownership', (s) => (s.data.campaign_runs![0]['user_id'] = 'another')],
  ['campaign revision', (s) => (s.data.campaign_runs![0]['version'] = 1)],
  ['creation key', (s) => (s.data.campaign_runs![0]['creation_key'] = 'another')],
  ['creation fingerprint', (s) => (s.data.campaign_runs![0]['creation_fingerprint'] = 'another')],
  ['timestamp', (s) => (s.data.campaign_runs![0]['updated_at'] = '2026-12-30T00:00:00.124+00:00')],
  ['campaign group', (s) => (s.data.parties![1]['campaign_run_id'] = null)],
  ['protagonist', (s) => (s.data.characters![0]['protagonist_ordinal'] = 2)],
  ['historical column', (s) => s.columns.get('campaign_runs')!.splice(7, 1)],
  [
    'changed array order',
    (s) => (s.data.combats![0]['snapshot'] = { actors: ['a', 'b'], phase: 'FINISHED' }),
  ],
  ['activity', (s) => s.activity.pop()],
  ['migration checksum', (s) => (s.migrations[3].checksum = 'b'.repeat(64))],
  [
    'initial node on a legacy campaign',
    (s) => (s.data.campaign_runs![0]['current_node_id'] = 'flood'),
  ],
  [
    'legacy state',
    (s) => (s.data.campaign_runs![0]['narrative_state'] = { schemaVersion: 1, variables: {} }),
  ],
  ['JSON null instead of SQL NULL', (s) => (s.emptyNarrative = false)],
  ['unexpected receipt', (s) => s.data.campaign_decisions!.push({ id: 'decision' })],
];
it.each(changes)('rejects post with %s', (_, change) => {
  const migrated = fixture(true);
  change(migrated);
  expect(() => buildManifest('post', migrated, reference)).toThrow(CheckError);
});

it('detects changed column metadata even for an empty table', () => {
  const before = fixture();
  const after = fixture(true);
  before.data.adventure_rewards = [];
  after.data.adventure_rewards = [];
  after.columns.get('adventure_rewards')!.push('unexpected');
  expect(() => buildManifest('post', after, buildManifest('pre', before))).toThrow(CheckError);
});

it.each([undefined, null, {}, { ...reference, c1: {} }, { ...reference, historical: {} }])(
  'requires both historical projections in the pre reference %#',
  (invalid) => {
    expect(() => buildManifest('post', fixture(true), invalid)).toThrow(CheckError);
  },
);

it('rejects schema objects from the wrong phase', () => {
  expect(() => buildManifest('pre', fixture(true))).toThrow(CheckError);
  expect(() => buildManifest('full', fixture())).toThrow(CheckError);
  const partial = fixture();
  partial.columns.get('campaign_runs')!.push('current_node_id');
  expect(() => buildManifest('pre', partial)).toThrow(CheckError);
});

it('includes decisions in full without fabricating a historical reference', () => {
  const migrated = fixture(true);
  migrated.emptyNarrative = false;
  Object.assign(migrated.data.campaign_runs![0], {
    content_version: '1.1.0',
    version: 1,
    current_node_id: 'sluice',
    narrative_state: { schemaVersion: 1, variables: {} },
  });
  migrated.data.campaign_decisions!.push({ id: 'decision', campaign_run_id: 'run' });
  const full = buildManifest('full', migrated);
  expect(full).not.toHaveProperty('c1');
  expect(full).not.toHaveProperty('historical');
  expect(full).toMatchObject({
    complete: { tables: { campaign_decisions: { count: 1, rows: [{ id: 'decision' }] } } },
  });
});
