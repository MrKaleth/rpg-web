import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const doubles = vi.hoisted(() => ({
  start: vi.fn(async () => ({ close: async () => undefined })),
  configure: vi.fn(),
  connect: vi.fn(async () => undefined),
  query: vi.fn(),
  end: vi.fn(async () => undefined),
}));
vi.mock('vitest/node', () => ({ startVitest: doubles.start }));
vi.mock('pg', () => ({
  Client: class {
    constructor(options: unknown) {
      doubles.configure(options);
    }

    connect = doubles.connect;
    query = doubles.query;
    end = doubles.end;
  },
}));

const target = 'rpg_campaign_test_local';
const identity = {
  database: target,
  username: 'tester',
  owner: 'tester',
  server: '127.0.0.1',
  port: 5432,
  schema: 'public',
  oid: 12345,
};
const run = () => import('./run-integrity.js');

beforeEach(() => {
  vi.resetModules();
  vi.spyOn(process, 'loadEnvFile').mockImplementation(() => undefined);
  for (const name of Object.keys(process.env))
    if (/^(PG|DATABASE_URL|SHADOW_DATABASE_URL)/i.test(name)) vi.stubEnv(name, undefined);
  vi.stubEnv('POSTGRES_DB', target);
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('POSTGRES_HOST', identity.server);
  vi.stubEnv('POSTGRES_PORT', String(identity.port));
  vi.stubEnv('POSTGRES_USER', identity.username);
  vi.stubEnv('POSTGRES_PASSWORD', 'fixture');
  doubles.query.mockResolvedValue({ rows: [identity] });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it.each([
  undefined,
  '',
  '   ',
  'rpg_web',
  'postgres',
  'template1',
  'rpg_dev',
  'rpg_contest_local',
  '.',
  '..',
])(
  'rejects an implicit, ambiguous or non-test destination before connecting (%#)',
  async (name) => {
    vi.stubEnv('POSTGRES_DB', name);
    await expect(run()).rejects.toThrow('POSTGRES_DB');
    expect(doubles.connect).not.toHaveBeenCalled();
    expect(doubles.start).not.toHaveBeenCalled();
  },
);

it.each([
  { database: 'another_test' },
  { username: 'other' },
  { owner: 'other' },
  { schema: 'other' },
  { port: 5433 },
  { server: '::1' },
  { oid: 0 },
])('checks the server identity before handing off to Vitest (%#)', async (change) => {
  doubles.query.mockResolvedValueOnce({ rows: [{ ...identity, ...change }] });
  await expect(run()).rejects.toThrow();
  expect(doubles.end).toHaveBeenCalledOnce();
  expect(doubles.start).not.toHaveBeenCalled();
});

it('blocks session options that could change the schema on only some clients', async () => {
  vi.stubEnv('PGOPTIONS', '-c search_path=other');
  await expect(run()).rejects.toThrow();
  expect(doubles.connect).not.toHaveBeenCalled();
  expect(doubles.start).not.toHaveBeenCalled();
});

it('hands the checked target to workers only after a read-only preflight', async () => {
  await run();
  expect(doubles.configure).toHaveBeenCalledWith(
    expect.objectContaining({ options: '-c default_transaction_read_only=on' }),
  );
  expect(doubles.query).toHaveBeenCalledOnce();
  expect(doubles.end).toHaveBeenCalledBefore(doubles.start);
  expect(doubles.start).toHaveBeenCalledWith(
    [],
    expect.objectContaining({
      env: expect.objectContaining({
        POSTGRES_DB: target,
        POSTGRES_HOST: identity.server,
        POSTGRES_USER: identity.username,
        POSTGRES_PORT: '5432',
      }),
    }),
  );
});
