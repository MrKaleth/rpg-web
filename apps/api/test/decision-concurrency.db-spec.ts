import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { createProtagonist } from '../src/modules/campaigns/protagonist.factory.js';
import {
  account,
  actor,
  barrier,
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
const alarm = 'sound-alarm';
const reused = 'IDEMPOTENCY_KEY_REUSED';
const conflict = 'CAMPAIGN_VERSION_CONFLICT';

async function held(pid: number) {
  const rows = await db.$queryRaw<{ pid: number }[]>`
    SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND pid=${pid}::int
    AND state='idle in transaction' AND xact_start IS NOT NULL
  `;
  expect(rows).toEqual([{ pid }]);
}

// El observador nunca consulta desde un pool de los dos escritores. El objeto
// de la sentencia bloqueada distingue la espera de fila de la de unicidad.
async function blocked(first: number, second: number, statement: 'row' | 'unique') {
  expect(new Set([first, second, observerPid]).size).toBe(3);
  const pattern =
    statement === 'row' ? '%campaign_runs%for update%' : '%insert%campaign_decisions%';
  await vi.waitFor(
    async () => {
      const rows = await db.$queryRaw<{ pid: number }[]>`
      SELECT pid FROM pg_stat_activity WHERE datname=current_database()
        AND pid=${second}::int AND wait_event_type='Lock' AND query ILIKE ${pattern}
        AND ${first}::int = ANY(pg_blocking_pids(pid))
    `;
      expect(rows).toEqual([{ pid: second }]);
    },
    { timeout: 3000, interval: 15 },
  );
}

const sameRun = [
  { scenario: '1 replay', sameKey: true, choice: rescue },
  { scenario: '2 changed intent', sameKey: true, choice: alarm },
  { scenario: '3a stale same choice', sameKey: false, choice: rescue },
  { scenario: '3b stale different choice', sameKey: false, choice: alarm },
  { scenario: '10 rollback', sameKey: true, choice: alarm },
] as const;

it.each(sameRun)(
  'serializes the same run · $scenario',
  async ({ scenario, sameKey, choice }) => {
    const setup = await actor(owner);
    const id = await setup.create([approach]);
    const before = await snapshot(id);
    const key = randomUUID();
    const rollback = scenario === '10 rollback';
    const gate = barrier();
    const first = await actor(owner, {
      afterInsert: gate,
      fault: rollback ? 'after insert' : undefined,
    });
    const second = await actor(owner);
    const left = first.post(id, 1, rescue, key);
    let right: ReturnType<typeof second.post>;
    try {
      await gate.wait();
      await held(first.pid);
      right = second.post(id, 1, choice, sameKey ? key : randomUUID());
      await blocked(first.pid, second.pid, 'row');
      expect(second.trace.hits).toEqual([]);
      await unchanged(before);
    } finally {
      gate.release();
    }
    const [a, b] = await Promise.all([left, right]);
    if (rollback) {
      failure(a, 500, 'CAMPAIGN_STATE_INCONSISTENT');
      await verifyDecision(b, id, 1, alarm);
    } else {
      await verifyDecision(a, id, 1, rescue);
      if (!sameKey || choice !== rescue) failure(b, 409, sameKey ? reused : conflict);
      else {
        expect(b.status).toBe(200);
        expect(b.body).toStrictEqual(a.body);
      }
    }
    expect(second.trace.hits).toEqual([sameKey && !rollback]);
    expect(second.trace.inserts).toBe(rollback ? 1 : 0);
    expect(second.trace.violations).toEqual([]);
    const { run, decisions } = await snapshot(id);
    expect(run.currentNodeId).toBe(rollback ? 'low-quarter' : 'current');
    expect(run.narrativeState).toEqual({
      schemaVersion: 1,
      variables: { 'sluice-choice': rollback ? 'ALARM' : 'RESCUE', 'heard-report': false },
    });
    expect(decisions[1].requestKey === key).toBe(true);
    console.log('decision', scenario, {
      observerPid,
      blocker: first.pid,
      waiting: second.pid,
      status: [a.status, b.status],
      revision: run.version,
    });
  },
  timeout,
);

const collisions = [
  { fault: undefined, status: 409, code: reused },
  { fault: 'missing winner', status: 500, code: 'CAMPAIGN_STATE_INCONSISTENT' },
  { fault: 'unavailable', status: 503, code: 'DATABASE_UNAVAILABLE' },
  { fault: 'lost ownership', status: 404, code: 'CAMPAIGN_RUN_NOT_FOUND' },
] as const;

it.each(collisions)(
  '4 · collides on the account key and rereads after rollback ($code)',
  async ({ fault, status, code }) => {
    const setup = await actor(owner);
    const a = await setup.create([approach]);
    const b = await setup.create([approach]);
    const before = await snapshot(b);
    const key = randomUUID();
    const missA = barrier();
    const missB = barrier();
    const inserted = barrier();
    const first = await actor(owner, { afterMiss: missA, afterInsert: inserted });
    const second = await actor(owner, {
      afterMiss: missB,
      fault,
      beforeRecovery: async () => {
        // Probar la liberación de B antes incluso de releer su propiedad.
        const unlocked =
          await db.$queryRaw`SELECT id FROM campaign_runs WHERE id=${b}::uuid FOR UPDATE NOWAIT`;
        expect(unlocked).toHaveLength(1);
        await unchanged(before);
      },
    });
    const left = first.post(a, 1, rescue, key);
    const right = second.post(b, 1, alarm, key);
    try {
      await Promise.all([missA.wait(), missB.wait()]);
      expect(first.trace.hits).toEqual([false]);
      expect(second.trace.hits).toEqual([false]);
      await held(first.pid);
      await held(second.pid);
      const unlocked = await db.$queryRaw`
      SELECT id FROM campaign_runs WHERE id IN (${a}::uuid, ${b}::uuid) FOR UPDATE SKIP LOCKED
    `;
      expect(unlocked).toEqual([]);
      missA.release();
      await inserted.wait();
      missB.release();
      await blocked(first.pid, second.pid, 'unique');
      expect(first.trace.updates).toEqual([1]);
      expect(second.trace.updates).toEqual([1]);
      expect(second.trace.attempts).toBe(1);
      expect(await db.campaignDecision.count({ where: { userId: owner, requestKey: key } })).toBe(
        0,
      );
      await unchanged(before);
    } finally {
      missA.release();
      missB.release();
      inserted.release();
    }
    const [winner, loser] = await Promise.all([left, right]);
    await verifyDecision(winner, a, 1, rescue);
    failure(loser, status, code);
    const { trace } = second;
    expect(trace.violations).toHaveLength(1);
    const violation = trace.violations[0];
    expect(violation.meta.driverAdapterError.cause.constraint.index).toBe(
      'campaign_decisions_user_request_key_key',
    );
    expect(trace.recoveryChecks).toBe(1);
    expect(trace.hits).toEqual(fault === 'lost ownership' ? [false] : [false, true]);
    expect(trace.attempts).toBe(1);
    expect(await db.campaignDecision.count({ where: { userId: owner, requestKey: key } })).toBe(1);
    await unchanged(before);
    console.log(
      'decision 4',
      JSON.stringify({
        observerPid,
        blocker: first.pid,
        waiting: second.pid,
        violation,
        rollback: true,
        recovery: code,
        status: loser.status,
      }),
    );

    // La consulta de replay ya ve al ganador. No hay segunda escritura ni colisión.
    const retry = await actor(owner);
    failure(await retry.post(b, 1, alarm, key), 409, reused);
    expect(retry.trace).toMatchObject({ hits: [true], attempts: 0, updates: [], violations: [] });
    await unchanged(before);
  },
  timeout,
);

it.each(['5 distinct keys', '6 distinct accounts'])(
  'allows independent commits · %s',
  async (scenario) => {
    const distinct = scenario === '6 distinct accounts';
    const other = distinct ? await account() : owner;
    const setup = await actor(owner);
    const classic = await db.party.create({
      data: {
        userId: owner,
        name: 'Classic',
        characters: {
          create: {
            ...createProtagonist({ name: 'Ada', classId: 'fighter' }),
            protagonistOrdinal: null,
          },
        },
      },
    });
    const a = await setup.create();
    const second = await actor(other);
    const b = await second.create();
    const before = await snapshot(a);
    const gate = barrier();
    const first = await actor(owner, { afterInsert: gate });
    const key = randomUUID();
    const left = first.post(a, 0, approach, key);
    try {
      await gate.wait();
      const right = await second.post(b, 0, approach, distinct ? key : randomUUID());
      await verifyDecision(right, b, 0, approach);
      await unchanged(before);
      const classicResponse = await setup.http.get('/api/party').timeout(3000).expect(200);
      expect(classicResponse.body.id).toBe(classic.id);
      expect(
        await db.$queryRaw`
      SELECT p.id FROM parties p JOIN characters c ON p.id=c.party_id JOIN users u ON u.id=p.user_id
      WHERE u.id=${owner}::uuid AND p.campaign_run_id IS NULL FOR UPDATE OF u,p,c NOWAIT
    `,
      ).toEqual([{ id: classic.id }]);
      expect(new Set([first.pid, second.pid, observerPid]).size).toBe(3);
      await held(first.pid);
    } finally {
      gate.release();
    }
    await verifyDecision(await left, a, 0, approach);
    const rows = await db.campaignDecision.findMany({
      where: { requestKey: key, userId: { in: [owner, other] } },
    });
    expect(rows).toHaveLength(distinct ? 2 : 1);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
    console.log('decision', scenario, {
      observerPid,
      held: first.pid,
      committedBeforeRelease: second.pid,
      classic: true,
    });
  },
  timeout,
);

it(
  '7 · rejects a foreign run before consulting a known key',
  async () => {
    const own = await actor(owner);
    const other = await actor(await account());
    const a = await own.create();
    const b = await other.create();
    const before = await snapshot(b);
    const key = randomUUID();
    await verifyDecision(await own.post(a, 0, approach, key), a, 0, approach);
    const applicant = await actor(owner);
    failure(await applicant.post(b, 0, approach, key), 404, 'CAMPAIGN_RUN_NOT_FOUND');
    expect(applicant.trace.hits).toEqual([]);
    failure(await applicant.get(b), 404, 'CAMPAIGN_RUN_NOT_FOUND');
    await unchanged(before);
    console.log('decision 7', {
      observerPid,
      applicant: applicant.pid,
      status: 404,
      lookup: false,
    });
  },
  timeout,
);

it.each(['ACTIVE', 'ENDED', 'SUCCESSION_PENDING'] as const)(
  '8–9 · replays v3 and enforces conflict precedence at v5 (%s)',
  async (status) => {
    const setup = await actor(owner);
    const id = await setup.create([approach, rescue, 'escort-ferrywoman']);
    const key = randomUUID();
    const original = await setup.post(id, 3, 'aid-wounded', key);
    await verifyDecision(original, id, 3, 'aid-wounded');
    await verifyDecision(await setup.post(id, 4, 'secure-after-aid'), id, 4, 'secure-after-aid');
    const { updatedAt } = (await snapshot(id)).run;
    if (status === 'ENDED') {
      await db.campaignRun.update({
        where: { id },
        data: { status, endedAt: updatedAt, updatedAt, outcome: 'closed' },
      });
    } else if (status === 'SUCCESSION_PENDING') {
      await db.character.updateMany({
        where: { party: { campaignRunId: id, userId: owner } },
        data: { isProtagonist: false, partySlot: null },
      });
      await db.campaignRun.update({ where: { id }, data: { status, updatedAt } });
    }
    const before = await snapshot(id);
    const retry = await actor(owner);
    const replay = await retry.post(id, 3, 'aid-wounded', key);
    expect(replay.status).toBe(200);
    expect(replay.body).toStrictEqual(original.body);
    expect(retry.trace.history).toEqual([]);
    const detail = await retry.get(id);
    expect(detail.status).toBe(200);
    expect(detail.body).toMatchObject({
      version: 5,
      status,
      narrative: {
        currentNodeId: 'refuge-secured',
        choices: [],
        recap: [{ versionAfter: 2 }, { versionAfter: 4 }],
      },
    });
    failure(await retry.post(id, 4, 'secure-after-aid'), 409, conflict);
    const current = status === 'ACTIVE' ? 'NARRATIVE_NOT_AVAILABLE' : 'CAMPAIGN_NOT_ACTIVE';
    failure(await retry.post(id, 5, 'secure-after-aid'), 409, current);
    expect(retry.trace.attempts).toBe(0);
    await unchanged(before);
    console.log('decision 8–9', {
      observerPid,
      actor: retry.pid,
      status,
      replay: 200,
      detail: 5,
      stale: conflict,
      current,
    });
  },
  timeout,
);

it(
  'reads the complete original history when a commit splits the aggregate and receipt queries',
  async () => {
    const writer = await actor(owner);
    const id = await writer.create([approach]);
    const before = await writer.get(id);
    expect(before.status).toBe(200);
    expect(before.body).toMatchObject({
      version: 1,
      narrative: { currentNodeId: 'sluice', recap: [] },
    });
    const aggregate = barrier();
    const reader = await actor(owner, { afterAggregate: aggregate });
    const pending = reader.get(id);
    try {
      await aggregate.wait();
      expect(reader.trace.history).toEqual([]);
      expect(writer.pid).not.toBe(reader.pid);
      await held(reader.pid);
      await verifyDecision(await writer.post(id, 1, rescue), id, 1, rescue);
      const after = await writer.get(id);
      expect(after.status).toBe(200);
      expect(after.body).toMatchObject({
        version: 2,
        narrative: { currentNodeId: 'current', recap: [{ versionAfter: 2 }] },
      });
      await held(reader.pid);
    } finally {
      aggregate.release();
    }
    const result = await pending;
    expect(result.status).toBe(200);
    expect(result.body).toStrictEqual(before.body);
    expect(reader.trace.history).toEqual([1]);
    console.log('decision RepeatableRead', {
      observerPid,
      reader: reader.pid,
      writer: writer.pid,
      read: 1,
      committed: 2,
    });
  },
  timeout,
);
