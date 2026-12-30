import { randomUUID } from 'node:crypto';
import { loadRun } from '../src/modules/campaigns/campaign.repository.js';
import { parseDecision } from '../src/modules/campaigns/campaign-request.js';
import { saveDecision } from '../src/modules/campaigns/decision.repository.js';
import { expect, it, vi } from 'vitest';
import {
  actor,
  db,
  failure,
  observerPid,
  owner,
  snapshot,
  timeout,
  unchanged,
  verifyDecision,
} from './decision.fixture.js';

const approach = 'approach-sluice';
const rescue = 'rescue-ferrywoman';
const inconsistent = 'CAMPAIGN_STATE_INCONSISTENT';

async function verifyRollback(before: Awaited<ReturnType<typeof snapshot>>, key: string) {
  const { id } = before.run;
  expect(
    await db.$queryRaw`SELECT id FROM campaign_runs WHERE id=${id}::uuid FOR UPDATE NOWAIT`,
  ).toHaveLength(1);
  await unchanged(before);
  expect(await db.campaignDecision.count({ where: { userId: owner, requestKey: key } })).toBe(0);
}

const faults = [
  { fault: 'overflow', attempts: 0, inserts: 0 },
  { fault: 'after update', attempts: 0, inserts: 0 },
  { fault: 'after insert', attempts: 1, inserts: 1 },
  { fault: 'verification', attempts: 1, inserts: 1 },
  { fault: 'wrong read', attempts: 1, inserts: 1 },
  { fault: 'zero rows', attempts: 0, inserts: 0 },
  { fault: 'duplicate PK', attempts: 1, inserts: 0 },
  { fault: 'duplicate revision', attempts: 1, inserts: 0 },
] as const;

it.each(faults)(
  'rolls back $fault, retaining the original receipt and allowing one retry',
  async ({ fault, attempts, inserts }) => {
    const clean = await actor(owner);
    const id = await clean.create([approach]);
    const before = await snapshot(id);
    const key = randomUUID();
    const writer = await actor(owner, { fault, occupiedId: before.decisions[0].id });
    failure(await writer.post(id, 1, rescue, key), 500, inconsistent);
    const { trace } = writer;
    expect(trace).toMatchObject({
      numericOverflow: fault === 'overflow',
      attempts,
      inserts,
      updates: fault === 'overflow' ? [] : [fault === 'zero rows' ? 0 : 1],
      hits: [false],
      history: [1],
      recoveryChecks: 0,
    });
    if (fault === 'verification' || fault === 'wrong read')
      expect(trace.verifiedReads).toBeGreaterThan(0);
    const indexes = trace.violations.map((v) => v.meta.driverAdapterError.cause.constraint.index);
    if (fault === 'duplicate PK') expect(indexes).toEqual(['campaign_decisions_pkey']);
    else if (fault === 'duplicate revision')
      expect(indexes).toEqual(['campaign_decisions_run_version_after_key']);
    else expect(indexes).toEqual([]);
    await verifyRollback(before, key);
    const retry = await clean.post(id, 1, rescue, key);
    await verifyDecision(retry, id, 1, rescue);
    const confirmed = await snapshot(id);
    const replay = await clean.post(id, 1, rescue, key);
    expect(replay.status).toBe(200);
    expect(replay.body).toStrictEqual(retry.body);
    await unchanged(confirmed);
    console.log('decision rollback', {
      observerPid,
      actor: writer.pid,
      fault,
      indexes,
      unchanged: true,
      retry: retry.status,
    });
  },
  timeout,
);

it(
  'rejects a clock behind creation or the last decision and accepts the same millisecond',
  async () => {
    const clean = await actor(owner);
    const id = await clean.create();
    const initial = await snapshot(id);
    const firstTime = initial.run.createdAt.getTime() + 1000;
    // Solo se controla Date. Las barreras y plazos de PostgreSQL, Nest y Vitest siguen en tiempo real.
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(firstTime);
      await verifyDecision(await clean.post(id, 0, approach), id, 0, approach);
      const before = await snapshot(id);
      expect(before.run.updatedAt.getTime()).toBe(firstTime);
      const key = randomUUID();
      for (const earlier of [initial.run.createdAt.getTime() - 1, firstTime - 1]) {
        vi.setSystemTime(earlier);
        failure(await clean.post(id, 1, rescue, key), 500, inconsistent);
        await verifyRollback(before, key);
      }
      vi.setSystemTime(firstTime);
      const retry = await clean.post(id, 1, rescue, key);
      await verifyDecision(retry, id, 1, rescue);
      const saved = await snapshot(id);
      expect(saved.decisions.map((receipt) => receipt.createdAt.getTime())).toEqual([
        firstTime,
        firstTime,
      ]);
      vi.setSystemTime(firstTime + 1);
      const replay = await clean.post(id, 1, rescue, key);
      expect(replay.status).toBe(200);
      expect(replay.body).toStrictEqual(retry.body);
      await unchanged(saved);
      console.log('decision clock', {
        observerPid,
        actor: clean.pid,
        regressions: 2,
        unchanged: true,
        equalTime: true,
      });
    } finally {
      vi.useRealTimers();
    }
  },
  timeout,
);

it(
  'persists and replays the last INT4 step independently of the five-step story',
  async () => {
    const api = await actor(owner);
    const id = await api.create();
    const max = 2147483647;
    const key = randomUUID();
    const command = {
      userId: owner,
      ...parseDecision(
        id,
        { expectedVersion: max - 1, choiceId: approach },
        ['Idempotency-Key', key],
        {},
      ),
    };
    const row = await db.$transaction(async (tx) => {
      await tx.campaignRun.update({ where: { id, userId: owner }, data: { version: max - 1 } });
      const run = await loadRun(tx, owner, id);
      if (!run) throw new Error('Missing fixture');
      return saveDecision(tx, command, run, {
        position: {
          currentNodeId: 'sluice',
          narrativeState: {
            schemaVersion: 1,
            variables: { 'sluice-choice': 'UNDECIDED', 'heard-report': false },
          },
        },
        transition: { fromNodeId: 'flood', choiceId: approach, toNodeId: 'sluice' },
      });
    });
    const before = await snapshot(id);
    expect(before.run.version).toBe(max);
    expect(before.decisions).toHaveLength(1);
    const replay = await api.post(id, max - 1, approach, key);
    expect(replay.status).toBe(200);
    expect(replay.body).toStrictEqual({
      decisionId: row.id,
      campaignRunId: id,
      choiceId: approach,
      versionBefore: max - 1,
      versionAfter: max,
      committedAt: row.createdAt.toISOString(),
    });
    failure(await api.post(id, max - 1, approach), 409, 'CAMPAIGN_VERSION_CONFLICT');
    failure(await api.post(id, max, approach), 400, 'INVALID_REQUEST');
    await unchanged(before);
  },
  timeout,
);

it(
  'distinguishes a contradictory stored fingerprint from another valid intention',
  async () => {
    const api = await actor(owner);
    const id = await api.create();
    const key = randomUUID();
    const { run } = await snapshot(id);
    await db.campaignDecision.create({
      data: {
        campaignRunId: id,
        userId: owner,
        requestKey: key,
        requestFingerprint: '0'.repeat(64),
        versionBefore: 0,
        versionAfter: 1,
        fromNodeId: 'flood',
        choiceId: approach,
        toNodeId: 'sluice',
        contentVersion: '1.1.0',
        createdAt: run.createdAt,
      },
    });
    await db.campaignRun.update({
      where: { id },
      data: { version: 1, currentNodeId: 'sluice', updatedAt: run.createdAt },
    });
    const before = await snapshot(id);
    for (const choice of [approach, rescue])
      failure(await api.post(id, 0, choice, key), 500, inconsistent);
    await unchanged(before);
  },
  timeout,
);
