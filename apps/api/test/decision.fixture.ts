import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import request, { type Response, type Test as HttpRequest } from 'supertest';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { z } from 'zod';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { assertLocalDevelopment, getDatabaseUrl } from '../src/database/database-config.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { Prisma, PrismaClient } from '../src/generated/prisma/client.js';
import { CurrentUserService } from '../src/modules/users/current-user.service.js';

const route = '/api/campaign-runs';
export const timeout = 20_000;
const pools: PrismaClient[] = [];
const apps: INestApplication<Server>[] = [];
const pending: Promise<Response>[] = [];
const releases: (() => void)[] = [];
export let db: PrismaClient;
export let observerPid: number;
export let owner: string;

// Un pool de una sola conexión por participante mantiene estable el PID observado.
async function session() {
  assertLocalDevelopment();
  const target = process.env['POSTGRES_DB'];
  if (!target || target === 'rpg_web') throw new Error('Temporary integration database required');
  const adapter = new PrismaPg({
    connectionString: getDatabaseUrl(),
    max: 1,
    idleTimeoutMillis: 0,
    connectionTimeoutMillis: 3000,
    statement_timeout: 8000,
    options: '-c timezone=UTC',
  });
  const client = new PrismaClient({ adapter, transactionOptions: { timeout: 10_000 } });
  pools.push(client);
  const [identity] = await client.$queryRaw<{ pid: number; database: string; schema: string }[]>`
    SELECT pg_backend_pid() AS pid, current_database() AS database, current_schema() AS schema
  `;
  expect(identity).toMatchObject({ database: target, schema: 'public' });
  return { client, pid: identity.pid };
}

// Cada caso usa propietarios nuevos. La retirada de la BD desechable incluye los
// recibos inmutables y sus partidas, que la FK impide eliminar por separado.
export async function account() {
  const id = randomUUID();
  await db.user.create({ data: { id, username: id } });
  return id;
}

beforeEach(async () => {
  const observer = await session();
  db = observer.client;
  observerPid = observer.pid;
  owner = await account();
});

afterEach(async () => {
  try {
    for (const release of releases.splice(0)) release();
    await Promise.allSettled(pending.splice(0));
    await Promise.all(apps.splice(0).map((app) => app.close()));
  } finally {
    await Promise.all(pools.splice(0).map((pool) => pool.$disconnect()));
  }
});

export function barrier() {
  let release!: () => void;
  let reached = false;
  const open = new Promise<void>((resolve) => {
    release = resolve;
  });
  releases.push(release);
  return {
    release,
    pause() {
      reached = true;
      return open;
    },
    wait: () => vi.waitFor(() => expect(reached).toBe(true), { timeout: 3000 }),
  };
}

export async function snapshot(id: string) {
  const [run, decisions] = await db.$transaction(
    [
      db.campaignRun.findUniqueOrThrow({
        where: { id },
        include: { party: { include: { characters: { orderBy: { id: 'asc' } } } } },
      }),
      db.campaignDecision.findMany({
        where: { campaignRunId: id },
        orderBy: { versionAfter: 'asc' },
      }),
    ],
    { isolationLevel: 'RepeatableRead' },
  );
  return { run, decisions };
}

export async function unchanged(before: Awaited<ReturnType<typeof snapshot>>) {
  // Sin volcar claves o huellas en un diff de Vitest.
  expect(isDeepStrictEqual(await snapshot(before.run.id), before)).toBe(true);
}

const violation = z.object({
  code: z.literal('P2002'),
  meta: z.object({
    modelName: z.literal('CampaignDecision'),
    driverAdapterError: z.object({
      cause: z.object({
        kind: z.literal('UniqueConstraintViolation'),
        originalCode: z.literal('23505'),
        constraint: z.object({ index: z.string() }),
      }),
    }),
  }),
});

type Gate = ReturnType<typeof barrier>;
interface Options {
  afterMiss?: Gate;
  afterInsert?: Gate;
  afterAggregate?: Gate;
  beforeRecovery?: () => Promise<void>;
  fault?:
    | 'overflow'
    | 'after update'
    | 'after insert'
    | 'verification'
    | 'wrong read'
    | 'zero rows'
    | 'duplicate PK'
    | 'duplicate revision'
    | 'missing winner'
    | 'unavailable'
    | 'lost ownership';
  occupiedId?: string;
}

export async function actor(userId: string, options: Options = {}) {
  const { client: pool, pid } = await session();
  expect(pid).not.toBe(observerPid);
  const { fault } = options;
  const trace = {
    hits: [] as boolean[],
    history: [] as number[],
    updates: [] as number[],
    attempts: 0,
    inserts: 0,
    numericOverflow: false,
    verifiedReads: 0,
    recoveryChecks: 0,
    violations: [] as z.infer<typeof violation>[],
  };

  const client = pool.$extends({
    query: {
      campaignRun: {
        async findUnique({ args, query }) {
          if (trace.violations.length) {
            await options.beforeRecovery?.();
            trace.recoveryChecks++;
          }
          const row = await query(args);
          if (trace.violations.length && fault === 'lost ownership') return null;
          if (row && Object.hasOwn(row, 'party')) await options.afterAggregate?.pause();
          if (row && row.version !== undefined && trace.inserts && fault === 'wrong read') {
            trace.verifiedReads++;
            return { ...row, version: row.version + 1 };
          }
          return row;
        },
        async updateMany({ args, query }) {
          if (fault === 'zero rows') args.where = { ...args.where, id: randomUUID() };
          if (fault === 'overflow') args.data.version = { increment: 2147483647 };
          const result = await query(args).catch((error: unknown) => {
            trace.numericOverflow =
              error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2020';
            throw error;
          });
          trace.updates.push(result.count);
          if (fault === 'after update') throw new Error('Failure after run update');
          return result;
        },
      },
      campaignDecision: {
        async findUnique({ args, query }) {
          if (!args.where.userId_requestKey) {
            trace.verifiedReads++;
            if (fault === 'verification') throw new Error('Failure during receipt verification');
            return query(args);
          }
          const receipt = await query(args);
          trace.hits.push(receipt !== null);
          if (trace.violations.length) {
            if (fault === 'missing winner') return null;
            if (fault === 'unavailable')
              throw new Prisma.PrismaClientKnownRequestError('Unavailable', {
                code: 'P1001',
                clientVersion: Prisma.prismaVersion.client,
              });
          }
          if (!receipt) await options.afterMiss?.pause();
          return receipt;
        },
        async findMany({ args, query }) {
          const rows = await query(args);
          trace.history.push(rows.length);
          return rows;
        },
        async create({ args, query }) {
          trace.attempts++;
          if (fault === 'duplicate PK') args.data.id = options.occupiedId;
          if (fault === 'duplicate revision') {
            args.data.versionBefore = 0;
            args.data.versionAfter = 1;
          }
          const row = await query(args).catch((error: unknown) => {
            const parsed = violation.safeParse(error);
            if (parsed.success) trace.violations.push(parsed.data);
            throw error;
          });
          trace.inserts++;
          await options.afterInsert?.pause();
          if (fault === 'after insert') throw new Error('Failure after receipt insert');
          return row;
        },
      },
    },
  });
  const fixture = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue({ client })
    .overrideProvider(CurrentUserService)
    .useValue({ getCurrentUserId: async () => userId })
    .compile();
  const app = fixture.createNestApplication<INestApplication<Server>>();
  apps.push(app);
  configureApp(app);
  await app.init();

  const http = request(app.getHttpServer());
  function send(call: HttpRequest) {
    const response = Promise.resolve(call.timeout(12_000));
    void response.catch(() => undefined);
    pending.push(response);
    return response;
  }

  function post(id: string, expectedVersion: number, choiceId: string, key: string = randomUUID()) {
    return send(
      http
        .post(route + '/' + id + '/decisions')
        .set('Idempotency-Key', key)
        .send({ expectedVersion, choiceId }),
    );
  }

  async function create(steps: readonly string[] = []) {
    const response = await http
      .post(route)
      .set('Idempotency-Key', randomUUID())
      .send({
        campaignId: 'last-bell',
        contentVersion: '1.1.0',
        protagonist: { name: 'Ada', classId: 'fighter' },
      })
      .timeout(8000)
      .expect(201);
    const id = z.uuid().parse(response.body.campaignRunId);
    for (const [index, choice] of steps.entries())
      expect((await post(id, index, choice)).status).toBe(200);
    return id;
  }

  return { pid, trace, post, create, get: (id: string) => send(http.get(route + '/' + id)), http };
}

export function failure(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(response.body).toEqual({ code, message: expect.stringMatching(/\S/) });
}

export async function verifyDecision(
  response: Response,
  id: string,
  previous: number,
  choiceId: string,
) {
  expect(response.status).toBe(200);
  expect(response.headers['cache-control']).toBe('no-store');
  const { run, decisions } = await snapshot(id);
  expect(run.version).toBe(previous + 1);
  expect(decisions).toHaveLength(previous + 1);
  const row = decisions[previous];
  expect(row.userId).toBe(run.userId);
  expect(row.versionBefore).toBe(previous);
  expect(row.versionAfter).toBe(previous + 1);
  expect(row.choiceId).toBe(choiceId);
  expect(row.toNodeId).toBe(run.currentNodeId);
  expect(row.createdAt).toEqual(run.updatedAt);
  expect(response.body).toStrictEqual({
    decisionId: row.id,
    campaignRunId: id,
    choiceId,
    versionBefore: previous,
    versionAfter: previous + 1,
    committedAt: row.createdAt.toISOString(),
  });
}
