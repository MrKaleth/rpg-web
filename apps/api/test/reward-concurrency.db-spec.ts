import { Client } from 'pg';
import type { Response, Test } from 'supertest';
import { expect, it, vi } from 'vitest';
import { getDatabaseUrl } from '../src/database/database-config.js';
import type { CombatResponseDto } from '../src/modules/combat/dto/combat-response.dto.js';
import { db, partyId, start } from './combat.fixture.js';
import { ledger, lethal, ordinary, prepareReward, strike } from './reward.fixture.js';

const runs = '/api/adventure-runs';
type Ledger = Awaited<ReturnType<typeof ledger>>;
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
  send(request: Test): Promise<Response>;
  waiting(table: Table, blocker?: number): Promise<number>;
  observer: Client;
}

// Dos sesiones de control independientes de las aplicaciones Nest y de la lectura del saldo.
// La barrera se abre solo tras comprobar la cadena real de espera en PostgreSQL.
async function hold(rows: Row[], schedule: (control: Schedule) => Promise<void>) {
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
          await schedule({ observer, send, waiting });
        });
      } finally {
        await holder.query('ROLLBACK');
      }
    });
  } finally {
    // Incluso si falla una aserción, permitir que cada petición termine antes de borrar sus datos.
    await Promise.allSettled(pending);
  }
  return Promise.all(pending);
}

async function verify(before: Ledger, status: 'VICTORY' | 'ABANDONED' | 'ACTIVE', created = false) {
  const after = await ledger();
  const paid = status === 'VICTORY';
  const [original] = before.runs;
  const run = after.runs.find((r) => r.id === original.id);
  expect(after.runs).toHaveLength(created ? 2 : 1);
  expect(after.runs.filter((r) => r.status === 'ACTIVE')).toHaveLength(
    created || status === 'ACTIVE' ? 1 : 0,
  );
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
    characters: before.party.characters.map((c) =>
      paid && c.partySlot !== null
        ? { ...c, experience: c.experience + 100, updatedAt: expect.any(Date) }
        : c,
    ),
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
it.each(['creation', 'victory'])(
  'serializes creation and final victory with %s first',
  async (first) => {
    const combat = await prepareReward();
    const before = await ledger();
    const final = await start([...lethal]);
    const creator = await start([20, 15, 12, 8, 7]);
    const create = () => creator.http.post(runs).send({ adventureId: 'goblin-hideout' });
    const closingFirst = first === 'victory';
    const row: Row = closingFirst ? ['combats', combat.combatId] : ['parties', partyId];
    const responses = await hold([row], async ({ send, waiting }) => {
      const getParty = creator.repository.getParty.bind(creator.repository);
      function staleCreation() {
        vi.spyOn(creator.repository, 'getParty').mockImplementationOnce(async (id) => {
          const party = await getParty(id);
          return party && { ...party, adventureRuns: [] };
        });
        return create();
      }
      void send(closingFirst ? strike(final, combat) : staleCreation());
      const pid = await waiting(row[0]);
      if (closingFirst) {
        await create().expect(409, { code: 'ACTIVE_ADVENTURE_EXISTS' }).timeout(3000);
      }
      void send(closingFirst ? staleCreation() : strike(final, combat));
      await waiting('parties', pid);
    });
    const victory = responses[closingFirst ? 0 : 1];
    const creation = responses[closingFirst ? 1 : 0];
    expect(victory.status).toBe(200);
    expect(victory.body).toMatchObject({ status: 'VICTORY', runPhase: 'COMPLETED' });
    expect(creation.status).toBe(closingFirst ? 201 : 409);
    const after = await verify(before, 'VICTORY', closingFirst);
    if (closingFirst) {
      const active = after.runs.find((r) => r.status === 'ACTIVE');
      expect(active).toMatchObject({ reward: null, combats: [{ status: 'ACTIVE', version: 0 }] });
      expect(creation.body).toMatchObject({ run: { id: active?.id, grantedRewards: null } });
    } else expect(creation.body).toEqual({ code: 'ACTIVE_ADVENTURE_EXISTS' });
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
