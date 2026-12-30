import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { createPrismaClient } from '../src/database/prisma-client.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { CurrentUserService } from '../src/modules/users/current-user.service.js';
import { db, initiative, otherId, ownerId, partyId, start, stored } from './combat.fixture.js';
import { independentReconciliation } from './reward-progression.fixture.js';

const route = '/api/campaign-runs';
const owners = { userId: { in: [ownerId, otherId] } };
const timeout = 15_000;
const pending: Promise<Response>[] = [];
const apps: INestApplication<Server>[] = [];
const writers: ReturnType<typeof createPrismaClient>[] = [];

afterEach(async () => {
  await Promise.allSettled(pending.splice(0));
  try {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  } finally {
    await Promise.all(writers.splice(0).map((client) => client.$disconnect()));
    // combat.fixture se ocupa después de los recursos clásicos, las campañas y los usuarios.
    const groups = { ...owners, campaignRunId: { not: null } };
    await db.$transaction([
      db.character.deleteMany({ where: { party: groups } }),
      db.party.deleteMany({ where: groups }),
    ]);
  }
});

// Proyección deliberadamente limitada, sin mensajes del driver ni valores de clave.
const violation = z.object({
  code: z.literal('P2002'),
  meta: z.object({
    modelName: z.string(),
    driverAdapterError: z.object({
      cause: z.object({
        kind: z.literal('UniqueConstraintViolation'),
        originalCode: z.literal('23505'),
        constraint: z.object({ index: z.string() }),
      }),
    }),
  }),
});

const steps = ['campaign', 'party', 'character', 'verification'] as const;
type Step = (typeof steps)[number];
type Fault = Step | 'unrelated unique index' | 'missing winner';

interface Options {
  user?: string;
  hold?: Promise<void>;
  fault?: Fault;
  occupiedId?: string;
}

// Cada aplicación escribe con su propio pool. Las extensiones dejan ejecutar el SQL real.
async function contender({ user = ownerId, hold, fault, occupiedId }: Options = {}) {
  const writer = createPrismaClient();
  writers.push(writer);
  const [session] = await writer.$queryRaw<{ pid: number; database: string }[]>`
    SELECT pg_backend_pid() AS pid, current_database() AS database
  `;
  expect(session.database).toBe(process.env['POSTGRES_DB']);
  const progress: Step[] = [];
  const collisions: z.infer<typeof violation>[] = [];
  let rereads = 0;
  function record(error: unknown): never {
    const parsed = violation.safeParse(error);
    if (parsed.success) collisions.push(parsed.data);
    throw error;
  }
  async function reached(step: Step) {
    progress.push(step);
    if (step === 'character' && hold) await hold;
    if (step === fault && step !== 'verification') throw new Error('Failure after ' + step);
  }
  const client = writer.$extends({
    query: {
      campaignRun: {
        async create({ args, query }) {
          const row = await query(args).catch(record);
          await reached('campaign');
          return row;
        },
        async findUnique({ args, query }) {
          const row = await query(args);
          if (progress.includes('character')) {
            await reached('verification');
            if (fault === 'verification') return null;
          } else if (collisions.length) {
            rereads++;
            if (fault === 'missing winner') return null;
          }
          return row;
        },
      },
      party: {
        async create({ args, query }) {
          const row = await query(args);
          await reached('party');
          return row;
        },
      },
      character: {
        async create({ args, query }) {
          if (fault === 'unrelated unique index') {
            return query({ ...args, data: { ...args.data, id: occupiedId } }).catch(record);
          }
          const row = await query(args);
          await reached('character');
          return row;
        },
      },
    },
  });
  const fixture = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue({ client })
    .overrideProvider(CurrentUserService)
    .useValue({ getCurrentUserId: async () => user })
    .compile();
  const app = fixture.createNestApplication<INestApplication<Server>>();
  apps.push(app);
  configureApp(app);
  await app.init();
  function post(key: string, name = 'Ada') {
    const call = request(app.getHttpServer())
      .post(route)
      .set('Idempotency-Key', key)
      .send({
        campaignId: 'last-bell',
        contentVersion: '1.1.0',
        protagonist: { name, classId: 'fighter' },
      })
      .timeout(8000);
    const response = Promise.resolve(call);
    void response.catch(() => undefined);
    pending.push(response);
    return response;
  }
  return { post, progress, collisions, rereads: () => rereads, pid: session.pid };
}

async function snapshot() {
  const [campaigns, parties] = await db.$transaction(
    [
      db.campaignRun.findMany({
        where: owners,
        orderBy: { id: 'asc' },
        select: {
          id: true,
          userId: true,
          createdAt: true,
          updatedAt: true,
          version: true,
          status: true,
          contentVersion: true,
          currentNodeId: true,
          narrativeState: true,
          decisions: { select: { id: true } },
        },
      }),
      db.party.findMany({
        where: owners,
        orderBy: { id: 'asc' },
        include: { characters: { orderBy: { id: 'asc' } } },
      }),
    ],
    { isolationLevel: 'RepeatableRead' },
  );
  return { campaigns, parties };
}

function created(response: Response) {
  expect(response.status).toBe(201);
  const { campaignRunId } = z.strictObject({ campaignRunId: z.uuid() }).parse(response.body);
  expect(response.headers['location']).toBe(route + '/' + campaignRunId);
  return campaignRunId;
}

async function verify(expected: { id: string; userId: string }[]) {
  const { campaigns, parties } = await snapshot();
  expect(campaigns).toHaveLength(expected.length);
  expect(parties).toHaveLength(expected.length + 1);
  for (const { id, userId } of expected) {
    const run = campaigns.find((c) => c.id === id);
    expect(run).toMatchObject({
      userId,
      status: 'ACTIVE',
      version: 0,
      contentVersion: '1.1.0',
      currentNodeId: 'flood',
      narrativeState: {
        schemaVersion: 1,
        variables: { 'sluice-choice': 'UNDECIDED', 'heard-report': false },
      },
      decisions: [],
      createdAt: expect.any(Date),
    });
    expect(run?.updatedAt).toEqual(run?.createdAt);
    const group = parties.find((p) => p.campaignRunId === id);
    expect(group).toMatchObject({
      userId,
      gold: 0,
      characters: [
        {
          name: 'Ada',
          classId: 'fighter',
          isProtagonist: true,
          partySlot: 0,
          protagonistOrdinal: 1,
          experience: 0,
          level: 1,
          maxHp: 12,
        },
      ],
    });
  }
  return parties.find((party) => party.id === partyId);
}

// Los tres INSERT ya se ejecutaron y la transacción sigue abierta. El observador
// comprueba la sesión real de PostgreSQL antes de arrancar la operación competidora.
async function holdInsert(key: string, work: (pid: number) => Promise<void>, rollback = false) {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = await contender({ hold, fault: rollback ? 'character' : undefined });
  const response = first.post(key);
  try {
    await vi.waitFor(
      async () => {
        expect(first.progress).toEqual(['campaign', 'party', 'character']);
        const state = await db.$queryRaw<{ open: boolean }[]>`
          SELECT state='idle in transaction' AND backend_xid IS NOT NULL AS open
          FROM pg_stat_activity WHERE datname=current_database() AND pid=${first.pid}::int
        `;
        expect(state).toEqual([{ open: true }]);
      },
      { timeout: 2200, interval: 15 },
    );
    expect(await snapshot()).toMatchObject({ campaigns: [], parties: [{ id: partyId }] });
    await work(first.pid);
  } finally {
    release();
  }
  return response;
}

const races = [
  'replay',
  'different name',
  'different key',
  'different user',
  'rollback',
  'missing winner',
] as const;
it.each(races)(
  'coordinates two HTTP creations with independent sessions: %s',
  async (scenario) => {
    const key = randomUUID();
    const user = scenario === 'different user' ? otherId : ownerId;
    const independent = scenario === 'different key' || user !== ownerId;
    const rollback = scenario === 'rollback';
    const second = await contender({
      user,
      fault: scenario === 'missing winner' ? 'missing winner' : undefined,
    });
    const initial = await snapshot();
    let reply!: Promise<Response>;
    const result = await holdInsert(
      key,
      async (pid) => {
        expect(second.pid).not.toBe(pid);
        reply = second.post(
          scenario === 'different key' ? randomUUID() : key,
          scenario === 'different name' ? 'Bea' : 'Ada',
        );
        if (independent) {
          // Solo el segundo escritor puede ser visible antes de liberar al primero.
          const id = created(await reply);
          expect(await verify([{ id, userId: user }])).toEqual(initial.parties[0]);
        } else {
          await vi.waitFor(
            async () => {
              const waiting = await db.$queryRaw<{ pid: number }[]>`
                SELECT pid FROM pg_stat_activity WHERE datname=current_database()
                AND pid=${second.pid}::int AND wait_event_type='Lock' AND query LIKE '%campaign_runs%'
                AND ${pid}::int = ANY(pg_blocking_pids(pid))
              `;
              expect(waiting).toEqual([{ pid: second.pid }]);
            },
            { timeout: 2200, interval: 15 },
          );
          expect(await snapshot()).toEqual(initial);
        }
      },
      rollback,
    );
    const competitor = await reply;
    const winners: { id: string; userId: string }[] = [];
    if (rollback) {
      expect(result.status).toBe(500);
      expect(result.body).toEqual({
        code: 'CAMPAIGN_STATE_INCONSISTENT',
        message: expect.stringMatching(/\S/),
      });
    } else winners.push({ id: created(result), userId: ownerId });
    if (independent || rollback) {
      expect(second.collisions).toEqual([]);
      winners.push({ id: created(competitor), userId: user });
    } else {
      expect(second.collisions).toHaveLength(1);
      expect(second.collisions[0].meta.modelName).toBe('CampaignRun');
      expect(second.collisions[0].meta.driverAdapterError.cause.constraint.index).toBe(
        'campaign_runs_user_creation_key_key',
      );
      expect(second.rereads()).toBe(1);
      if (scenario === 'replay') {
        expect(competitor.status).toBe(200);
        expect(competitor.body).toEqual(result.body);
        expect(competitor.headers['location']).toBe(result.headers['location']);
      } else if (scenario === 'different name') {
        expect(competitor.status).toBe(409);
        expect(competitor.body).toEqual({
          code: 'IDEMPOTENCY_KEY_REUSED',
          message: expect.stringMatching(/\S/),
        });
      } else {
        expect(competitor.status).toBe(500);
        expect(competitor.body).toEqual({
          code: 'CAMPAIGN_STATE_INCONSISTENT',
          message: expect.stringMatching(/\S/),
        });
      }
    }
    expect(new Set(winners.map((w) => w.id)).size).toBe(winners.length);
    expect(await verify(winners)).toEqual(initial.parties[0]);
  },
  timeout,
);

it.each(['combat', 'reconciliation'])(
  'does not block classic %s during campaign creation',
  async (operation) => {
    const combat = operation === 'combat' ? await start([...initiative]) : null;
    if (!combat) await db.character.updateMany({ where: { partyId }, data: { experience: 400 } });
    const [before] = (await snapshot()).parties;
    const response = await holdInsert(randomUUID(), async () => {
      await db.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM parties WHERE id=${partyId}::uuid FOR UPDATE NOWAIT`;
        await tx.$queryRaw`SELECT id FROM characters WHERE party_id=${partyId}::uuid FOR UPDATE NOWAIT`;
      });
      if (combat) {
        const encounter = await combat.create();
        expect((await stored(encounter.combatId)).adventureRun.partyId).toBe(partyId);
      } else {
        expect(await independentReconciliation()).toMatchObject({
          updated: 1,
          updatedIds: [before.characters[0].id],
        });
      }
      expect((await snapshot()).campaigns).toEqual([]);
    });
    const classic = await verify([{ id: created(response), userId: ownerId }]);
    expect(classic).toEqual(
      combat
        ? before
        : {
            ...before,
            characters: [
              { ...before.characters[0], level: 2, maxHp: 20, updatedAt: expect.any(Date) },
            ],
          },
    );
  },
  timeout,
);

it.each([...steps, 'unrelated unique index'] as const)(
  'rolls back after %s and permits one clean retry',
  async (fault) => {
    const key = randomUUID();
    const initial = await snapshot();
    const writer = await contender({ fault, occupiedId: initial.parties[0].characters[0].id });
    const failed = await writer.post(key);
    expect(failed.status).toBe(500);
    expect(failed.body).toEqual({
      code: 'CAMPAIGN_STATE_INCONSISTENT',
      message: expect.stringMatching(/\S/),
    });
    expect(writer.rereads()).toBe(0);
    if (fault === 'unrelated unique index') {
      expect(writer.progress).toEqual(['campaign', 'party']);
      expect(writer.collisions).toHaveLength(1);
      expect(writer.collisions[0].meta.driverAdapterError.cause.constraint.index).toBe(
        'characters_pkey',
      );
    } else expect(writer.progress).toEqual(steps.slice(0, steps.indexOf(fault) + 1));
    expect(await snapshot()).toEqual(initial);

    const clean = await contender();
    const retry = await clean.post(key);
    expect(await verify([{ id: created(retry), userId: ownerId }])).toEqual(initial.parties[0]);
    const saved = await snapshot();
    const replay = await clean.post(key);
    expect(replay.status).toBe(200);
    expect(replay.body).toEqual(retry.body);
    expect(replay.headers['location']).toBe(retry.headers['location']);
    expect(await snapshot()).toEqual(saved);
  },
  timeout,
);
