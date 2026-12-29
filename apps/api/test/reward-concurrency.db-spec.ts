import { Client } from 'pg';
import type { Response, Test } from 'supertest';
import { expect, it, vi } from 'vitest';
import { getDatabaseUrl } from '../src/database/database-config.js';
import type { CombatResponseDto } from '../src/modules/combat/dto/combat-response.dto.js';
import { db, partyId, route, start } from './combat.fixture.js';
import {
  ledger,
  lethal,
  ordinary,
  populateRewardParty,
  prepareReward,
  strike,
} from './reward.fixture.js';
import {
  independentReconciliation,
  reconciliationReport,
  progressed,
  setExperience,
  type Ledger,
} from './reward-progression.fixture.js';

const runs = '/api/adventure-runs';
type Result = Awaited<ReturnType<typeof independentReconciliation>>;
type Game = Awaited<ReturnType<typeof start>>;
const timeout = 15_000;

// Los identificadores se pasan siempre como parámetros. NOWAIT distingue una fila
// libre de una contención real, sin inferirla de la duración de una petición.
const statements = {
  parties: 'SELECT id FROM parties WHERE id = $1::uuid FOR UPDATE NOWAIT',
  adventure_runs: 'SELECT id FROM adventure_runs WHERE id = $1::uuid FOR UPDATE NOWAIT',
  combats: 'SELECT id FROM combats WHERE id = $1::uuid FOR UPDATE NOWAIT',
  characters: 'SELECT id FROM characters WHERE id = $1::uuid FOR UPDATE NOWAIT',
};
type Table = keyof typeof statements;
type Row = readonly [Table, string];

function lockOrder(before: Ledger): Row[] {
  const ids = before.party.characters.filter((c) => c.partySlot !== null).map((c) => c.id);
  const [run] = before.runs;
  return [
    ['parties', partyId],
    ['adventure_runs', run.id],
    ['combats', run.combats[1].id],
    ...ids.sort().map((id) => ['characters', id] as const),
  ];
}

function probeRows(before: Ledger): Row[] {
  const reserve = before.party.characters.find((c) => c.partySlot === null);
  if (!reserve) throw new Error('Expected a reserve');
  return [...lockOrder(before), ['characters', reserve.id]];
}

async function connection<T>(work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({
    connectionString: getDatabaseUrl(),
    connectionTimeoutMillis: 2500,
    statement_timeout: 3000,
  });
  try {
    await client.connect();
    return await work(client);
  } finally {
    await client.end();
  }
}

async function lock(client: Client, [table, id]: Row) {
  const result = await client.query(statements[table], [id]);
  expect(result.rowCount).toBe(1);
}

// El observador trabaja en autocommit. Cada bloqueo de sondeo se libera al terminar la sentencia.
async function blockedRows(observer: Client, rows: Row[]) {
  const blocked: Row[] = [];
  for (const row of rows) {
    try {
      await lock(observer, row);
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === '55P03')) throw error;
      blocked.push(row);
    }
  }
  return blocked;
}

interface Schedule {
  reconcile(): void;
  send(request: Test): Promise<Response>;
  waiting(table: Table, blocker?: number): Promise<number>;
  observer: Client;
}

// Dos sesiones de control independientes de las aplicaciones Nest y de la lectura del saldo.
// La barrera se abre solo tras comprobar la cadena real de espera en PostgreSQL.
async function hold(
  rows: Row[],
  schedule: (control: Schedule) => Promise<void>,
  results: Result[] = [],
  commitChange?: (holder: Client) => Promise<void>,
) {
  const checks: Promise<Result>[] = [];
  function reconcile() {
    const job = independentReconciliation();
    void job.catch(() => undefined);
    checks.push(job);
  }
  const pending: Promise<Response>[] = [];
  function send(request: Test) {
    const response = Promise.resolve(request.timeout(7500));
    // Propagar los fallos al recoger las respuestas, una vez liberada la barrera.
    void response.catch(() => undefined);
    pending.push(response);
    return response;
  }

  try {
    await connection(async (holder) => {
      await holder.query('BEGIN');
      try {
        for (const row of rows) await lock(holder, row);
        const pid = (await holder.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows[0]
          .pid;
        await connection(async (observer) => {
          function waiting(table: Table, blocker = pid) {
            return vi.waitFor(
              async () => {
                const result = await observer.query<{ pid: number; query: string }>(
                  `SELECT pid, query FROM pg_stat_activity
                 WHERE datname = current_database() AND wait_event_type = 'Lock'
                 AND $1::int = ANY(pg_blocking_pids(pid))`,
                  [blocker],
                );
                expect(
                  result.rows,
                  `Expected a waiter on ${table} behind PID ${blocker}`,
                ).toHaveLength(1);
                expect(result.rows[0].query).toContain(table);
                return result.rows[0].pid;
              },
              { timeout: 2200, interval: 15 },
            );
          }
          await schedule({ observer, send, waiting, reconcile });
        });
        if (commitChange) {
          await commitChange(holder);
          await holder.query('COMMIT');
        } else await holder.query('ROLLBACK');
      } catch (error) {
        await holder.query('ROLLBACK');
        throw error;
      }
    });
  } finally {
    // Incluso si falla una aserción, permitir que cada petición termine antes de borrar sus datos.
    await Promise.allSettled([...pending, ...checks]);
  }
  results.push(...(await Promise.all(checks)));
  return Promise.all(pending);
}

async function verify(before: Ledger, status: 'VICTORY' | 'ABANDONED' | 'ACTIVE') {
  const after = await ledger();
  const paid = status === 'VICTORY';
  const [original] = before.runs;
  const run = after.runs.find((r) => r.id === original.id);
  expect(after.runs).toHaveLength(1);
  expect(after.runs.filter((r) => r.status === 'ACTIVE')).toHaveLength(status === 'ACTIVE' ? 1 : 0);
  expect(after.runs.filter((r) => r.reward)).toHaveLength(paid ? 1 : 0);
  expect(run).toMatchObject({
    status: paid ? 'COMPLETED' : status,
    finishedAt: status === 'ACTIVE' ? null : expect.any(Date),
    combats: [
      original.combats[0],
      { id: original.combats[1].id, version: original.combats[1].version + 1, status },
    ],
  });
  if (status === 'ABANDONED') {
    expect(run?.combats[1].snapshot).toEqual(original.combats[1].snapshot);
  } else {
    expect(run?.combats[1].snapshot).toMatchObject({
      phase: paid ? 'FINISHED' : 'AWAITING_ACTION',
      outcome: paid ? 'VICTORY' : null,
      combatants: { e1: { currentHp: 0 }, e2: { currentHp: paid ? 0 : 7 } },
    });
  }

  const participants = before.party.characters.filter((c) => c.partySlot !== null);
  expect(participants).toHaveLength(3);
  expect(after.otherParty).toEqual(before.otherParty);
  expect(after.party).toEqual({
    ...before.party,
    gold: before.party.gold + (paid ? 25 : 0),
    updatedAt: paid ? expect.any(Date) : before.party.updatedAt,
    characters: paid ? progressed(before, true) : before.party.characters,
  });
  if (paid) {
    expect(run?.reward).toEqual({
      adventureRunId: original.id,
      gold: 25,
      grantedAt: expect.any(Date),
      experienceGrants: {
        schemaVersion: 1,
        entries: participants.map(({ id, name }) => ({
          characterId: id,
          characterName: name,
          xp: 100,
        })),
      },
    });
  } else expect(run?.reward).toBeNull();

  await connection(async (observer) => {
    expect(await blockedRows(observer, probeRows(before))).toEqual([]);
  });
  return after;
}

function abandon(game: Game, combat: CombatResponseDto) {
  return game.http.post(`${runs}/${combat.adventureRunId}/abandon`).send({
    expectedLastCombatId: combat.combatId,
    expectedCombatVersion: combat.version,
  });
}

// A y B. La primera transacción posee el intento pero aún no puede actualizar el combate.
// La segunda llega hasta su bloqueo tras calcular sobre la misma revisión confirmada.
it.each([
  ['strike', 'strike'],
  ['strike', 'abandon'],
  ['abandon', 'strike'],
] as const)(
  'serializes a final %s followed by a competing %s',
  async (first, second) => {
    const combat = await prepareReward();
    await setExperience(200);
    const before = await ledger();
    const left = await start([...lethal]);
    const right = await start([...lethal]);
    const [winner, loser] = await hold(
      [['combats', combat.combatId]],
      async ({ send, waiting }) => {
        void send(first === 'strike' ? strike(left, combat) : abandon(left, combat));
        const pid = await waiting('combats');
        void send(second === 'strike' ? strike(right, combat) : abandon(right, combat));
        await waiting(
          first === 'strike' && second === 'strike' ? 'parties' : 'adventure_runs',
          pid,
        );
      },
    );

    expect(winner.status).toBe(200);
    expect(loser.status).toBe(409);
    expect(loser.body).toEqual({
      code: second === 'strike' ? 'COMBAT_VERSION_CONFLICT' : 'ADVENTURE_STATE_CONFLICT',
    });
    if (first === 'strike') {
      expect(winner.body).toMatchObject({
        version: combat.version + 1,
        status: 'VICTORY',
        runPhase: 'COMPLETED',
        events: expect.arrayContaining([{ type: 'COMBAT_ENDED', outcome: 'VICTORY' }]),
      });
    } else {
      expect(winner.body).toMatchObject({ status: 'ABANDONED', grantedRewards: null });
    }
    await verify(before, first === 'strike' ? 'VICTORY' : 'ABANDONED');
  },
  timeout,
);

// C. Una lectura normal ve el intento activo hasta el commit. Para probar además la
// carrera de ambas escrituras, simulamos solo la omisión de esa comprobación previa.
// El contador, los bloqueos, el índice parcial, el cierre y el INSERT son reales.
async function observeCreation() {
  const rolls = [...initiative];
  const reads: (number | undefined)[][] = [];
  const observed = db.$extends({
    query: {
      character: {
        async findMany({ args, query }) {
          const result = await query(args);
          if (args.where?.partyId === partyId) reads.push(result.map((row) => row.level));
          return result;
        },
      },
    },
  });
  return { game: await start(rolls, observed), rolls, reads };
}

const initiative = [20, 15, 12, 8, 7];
const endpoints = [runs, route];
function create(game: Game, path: string) {
  return path === route
    ? game.http.post(path)
    : game.http.post(path).send({ adventureId: 'goblin-hideout' });
}

function checkActive(after: Ledger, level: number) {
  const active = after.runs.filter((run) => run.status === 'ACTIVE');
  expect(active).toHaveLength(1);
  const max = level === 2 ? 3 : 2;
  const resources = { spell_slot_1: { current: max, max } };
  expect(active[0]).toMatchObject({
    reward: null,
    combats: [
      {
        status: 'ACTIVE',
        version: 0,
        snapshot: {
          combatants: {
            p1: { level, maxHp: level === 2 ? 20 : 12 },
            p2: { level, maxHp: level === 2 ? 17 : 10, resources },
            p3: { level, maxHp: level === 2 ? 14 : 8, resources },
          },
        },
      },
    ],
  });
}

async function startFresh(path: string, before: Ledger) {
  const game = await start([...initiative]);
  await create(game, path).expect(201);
  const after = await ledger();
  expect(after.runs).toHaveLength(before.runs.length + 1);
  expect(after.runs.filter((r) => r.status !== 'ACTIVE')).toEqual(before.runs);
  expect(after.party).toEqual(before.party);
  expect(after.otherParty).toEqual(before.otherParty);
  checkActive(after, 2);
}

it.each(endpoints.flatMap((path) => [true, false].map((closingFirst) => ({ path, closingFirst }))))(
  'serializes $path and a level-up with victory first = $closingFirst',
  async ({ path, closingFirst }) => {
    const combat = await prepareReward();
    await setExperience(200);
    const before = await ledger();
    const final = await start([...lethal]);
    const { game: creator, rolls, reads } = await observeCreation();
    const code = path === route ? 'ACTIVE_COMBAT_EXISTS' : 'ACTIVE_ADVENTURE_EXISTS';
    const row: Row = closingFirst ? ['combats', combat.combatId] : ['parties', partyId];
    const responses = await hold([row], async ({ send, waiting }) => {
      const getParty = creator.repository.getParty.bind(creator.repository);
      function staleCreation() {
        vi.spyOn(creator.repository, 'getParty').mockImplementationOnce(async (id) => {
          const party = await getParty(id);
          return party && { ...party, adventureRuns: [] };
        });
        return create(creator, path);
      }
      void send(closingFirst ? strike(final, combat) : staleCreation());
      const pid = await waiting(row[0]);
      if (closingFirst) {
        await create(creator, path).expect(409, { code }).timeout(3000);
      }
      void send(closingFirst ? staleCreation() : strike(final, combat));
      await waiting('parties', pid);
      expect(rolls).toEqual([]);
      expect(reads).toEqual([]);
      expect(await ledger()).toEqual(before);
    });
    expect(reads).toEqual([closingFirst ? [2, 2, 2] : [1, 1, 1]]);
    const victory = responses[closingFirst ? 0 : 1];
    const creation = responses[closingFirst ? 1 : 0];
    expect(victory.status).toBe(200);
    expect(victory.body).toMatchObject({ status: 'VICTORY', runPhase: 'COMPLETED' });
    expect(creation.status).toBe(409);
    expect(creation.body).toEqual({ code: closingFirst ? 'ADVENTURE_STATE_CONFLICT' : code });
    const after = await verify(before, 'VICTORY');
    await startFresh(path, after);
  },
  timeout,
);

function partyRows(before: Ledger): Row[] {
  const ids = before.party.characters.map((c) => c.id).sort();
  return [['parties', partyId], ...ids.map((id) => ['characters', id] as const)];
}

it.each(
  endpoints.flatMap((path) => [true, false].map((reconcileFirst) => ({ path, reconcileFirst }))),
)(
  'revalidates $path after locking the party with reconciliation first = $reconcileFirst',
  async ({ path, reconcileFirst }) => {
    await populateRewardParty();
    await setExperience(300, true);
    const before = await ledger();
    const { game, rolls, reads } = await observeCreation();
    const rows = partyRows(before);
    const row = rows[reconcileFirst ? rows.length - 1 : 0];
    const results: Result[] = [];
    const [response] = await hold(
      [row],
      async ({ send, reconcile, waiting, observer }) => {
        if (reconcileFirst) reconcile();
        else void send(create(game, path));
        const pid = await waiting(row[0]);
        if (reconcileFirst) {
          expect(await blockedRows(observer, rows)).toEqual(rows);
          void send(create(game, path));
        } else reconcile();
        await waiting('parties', pid);
        expect(rolls).toEqual([]);
        expect(reads).toEqual([]);
        expect(await ledger()).toEqual(before);
      },
      results,
    );
    expect(reads).toEqual([reconcileFirst ? [2, 2, 2] : [1, 1, 1]]);
    expect(results).toEqual([reconciliationReport(before, 'all')]);
    const after = await ledger();
    expect(after).toEqual({
      ...before,
      party: { ...before.party, characters: progressed(before, false, true) },
      runs: reconcileFirst ? [] : expect.any(Array),
    });
    if (reconcileFirst) {
      expect(response.status).toBe(409);
      expect(response.body).toEqual({ code: 'ADVENTURE_STATE_CONFLICT' });
      await startFresh(path, after);
    } else {
      expect(response.status).toBe(201);
      expect(after.runs).toHaveLength(1);
      checkActive(after, 1);
    }
  },
  timeout,
);

it.each(['reconcile', 'victory', 'two reconciliations'])(
  'rechecks protected profiles after waiting behind %s',
  async (first) => {
    const combat = await prepareReward();
    await setExperience(300);
    const before = await ledger();
    const game = await start([...lethal]);
    const results: Result[] = [];
    const rows = partyRows(before);
    const row: Row = first === 'victory' ? ['combats', combat.combatId] : rows[rows.length - 1];
    const responses = await hold(
      [row],
      async ({ send, reconcile, waiting, observer }) => {
        if (first === 'victory') void send(strike(game, combat));
        else reconcile();
        const pid = await waiting(row[0]);
        if (first !== 'victory')
          expect(await blockedRows(observer, probeRows(before))).toEqual(
            probeRows(before).filter(([table]) => table === 'parties' || table === 'characters'),
          );
        if (first === 'reconcile') void send(strike(game, combat));
        else reconcile();
        await waiting('parties', pid);
        expect(await ledger()).toEqual(before);
      },
      results,
    );
    const upgraded = reconciliationReport(before, 'active');
    const unchanged = reconciliationReport(before, 'none');
    if (first === 'two reconciliations') {
      expect(results).toEqual([upgraded, unchanged]);
      expect(await ledger()).toEqual({
        ...before,
        party: { ...before.party, characters: progressed(before, false) },
      });
    } else {
      expect(responses[0].status).toBe(200);
      expect(results).toEqual([first === 'victory' ? unchanged : upgraded]);
      await verify(before, 'VICTORY');
    }
    const committed = await ledger();
    expect(await independentReconciliation()).toEqual(unchanged);
    expect(await ledger()).toEqual(committed);
  },
  timeout,
);

it(
  'settles a level-up without waiting for a reserve',
  async () => {
    const combat = await prepareReward();
    await setExperience(200);
    const before = await ledger();
    const reserve = probeRows(before).slice(-1);
    const game = await start([...lethal]);
    await hold(reserve, async ({ send, observer }) => {
      expect((await send(strike(game, combat))).status).toBe(200);
      expect(await blockedRows(observer, reserve)).toEqual(reserve);
    });
    await verify(before, 'VICTORY');
  },
  timeout,
);

// D y E. La petición completa, incluido el commit, debe terminar antes de soltar las filas.
it.each(['parties', 'characters'] as const)(
  'commits an ordinary action with %s held',
  async (table) => {
    const combat = await prepareReward(false);
    const before = await ledger();
    const game = await start([...ordinary]);
    const rows = probeRows(before).filter(([name]) => name === table);
    await hold(rows, async ({ send, observer }) => {
      const response = await send(strike(game, combat));
      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({ version: combat.version + 1, status: 'ACTIVE' });
      expect(await blockedRows(observer, rows)).toEqual(rows);
    });
    await verify(before, 'ACTIVE');
  },
  timeout,
);

it(
  'retains only the run and combat locks after the ordinary write, before commit',
  async () => {
    const combat = await prepareReward(false);
    const before = await ledger();
    const rows = probeRows(before);
    const seen: Row[][] = [];
    const instrumented = db.$extends({
      query: {
        combat: {
          async updateMany({ args, query }) {
            const result = await query(args);
            seen.push(await connection((observer) => blockedRows(observer, rows)));
            return result;
          },
        },
      },
    });
    const game = await start([...ordinary], instrumented);
    await strike(game, combat).expect(200);
    expect(seen).toEqual([[rows[1], rows[2]]]);
    await verify(before, 'ACTIVE');
  },
  timeout,
);

// F. En cada punto la transacción ya posee todas las filas anteriores y ninguna posterior.
// Los UUID de Lyra y Aldren están en orden inverso a sus slots. La reserva nunca se bloquea.
it.each([0, 1, 2, 3, 4, 5])(
  'waits at economic lock %i in party, run, combat and UUID order',
  async (index) => {
    const combat = await prepareReward();
    await setExperience(200);
    const before = await ledger();
    const game = await start([...lethal]);
    const rows = lockOrder(before);
    const current = rows[index];
    const [response] = await hold([current], async ({ observer, send, waiting }) => {
      void send(strike(game, combat));
      await waiting(current[0]);
      expect(await blockedRows(observer, probeRows(before))).toEqual(rows.slice(0, index + 1));
      expect(await ledger()).toEqual(before);
    });
    expect(response.status).toBe(200);
    await verify(before, 'VICTORY');
  },
  timeout,
);

it.each([1, 2, 3, 4])(
  're-reads a concurrently upgraded character at UUID position %i',
  async (index) => {
    await populateRewardParty();
    await setExperience(300, true);
    const before = await ledger();
    const rows = partyRows(before);
    const target = rows[index];
    const id = target[1];
    const expected = progressed(before, false, true);
    const changed = expected.find((member) => member.id === id);
    if (!changed) throw new Error('Missing fixture');
    const results: Result[] = [];
    const timestamp = new Date('2024-01-02T03:04:05.123Z');
    await hold(
      [target],
      async ({ waiting, observer, reconcile }) => {
        reconcile();
        await waiting('characters');
        expect(await blockedRows(observer, rows)).toEqual(rows.slice(0, index + 1));
        expect(await ledger()).toEqual(before);
      },
      results,
      async (holder) => {
        // La sesión que ya tenía el personaje confirma la mejora durante la espera.
        const result = await holder.query(
          'UPDATE characters SET level=2, max_hp=$1, updated_at=$2 WHERE id=$3::uuid AND party_id=$4::uuid AND level=1',
          [changed.maxHp, timestamp, id, partyId],
        );
        expect(result.rowCount).toBe(1);
      },
    );
    const updatedIds = rows
      .slice(1)
      .map((row) => row[1])
      .filter((candidate) => candidate !== id);
    expect(results).toEqual([{ updated: 3, skipped: 1, updatedIds, skippedIds: [id] }]);
    const after = await ledger();
    expect(after).toEqual({ ...before, party: { ...before.party, characters: expected } });
    expect(after.party.characters.find((member) => member.id === id)?.updatedAt).toEqual(timestamp);
  },
  timeout,
);
