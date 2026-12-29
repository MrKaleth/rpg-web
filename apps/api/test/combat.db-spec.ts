import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { Logger, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { combatSnapshotSchema, type DiceRoller } from '@rpg/engine';
import request from 'supertest';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { configureApp } from '../src/configure-app.js';
import { assertLocalDevelopment } from '../src/database/database-config.js';
import { createPrismaClient } from '../src/database/prisma-client.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { CombatModule } from '../src/modules/combat/combat.module.js';
import { CombatRepository } from '../src/modules/combat/combat.repository.js';
import { ServerDiceRoller } from '../src/modules/combat/dice-roller.js';
import type { CombatResponseDto } from '../src/modules/combat/dto/combat-response.dto.js';

const route = '/api/combats';
const ownerId = randomUUID();
const otherId = randomUUID();
const partyId = randomUUID();
const initiative = [20, 12, 8];
const firstStrike = [12, 4, 1]; // Cae un goblin y el superviviente falla el ataque.
const apps = new Set<INestApplication<Server>>();
let db: ReturnType<typeof createPrismaClient>;

beforeAll(() => {
  assertLocalDevelopment();
  db = createPrismaClient();
  return () => db.$disconnect();
});

beforeEach(async () => {
  // Las dos conexiones de la carrera deben poder leer la preparación ya confirmada.
  await db.$transaction([
    db.user.createMany({ data: [ownerId, otherId].map((id) => ({ id, username: id })) }),
    db.party.create({ data: { id: partyId, userId: ownerId, name: 'Test party', gold: 17 } }),
    db.character.create({
      data: {
        partyId,
        name: 'Ada',
        classId: 'fighter',
        isProtagonist: true,
        partySlot: 0,
        strength: 16,
        dexterity: 12,
        constitution: 14,
        intelligence: 10,
        wisdom: 13,
        charisma: 8,
        maxHp: 12,
        experience: 50,
      },
    }),
  ]);
  vi.stubEnv('DEV_USERNAME', ownerId);
  return async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    try {
      await Promise.all([...apps].map((app) => app.close()));
    } finally {
      apps.clear();
      await db.$transaction([
        db.combat.deleteMany({ where: { adventureRun: { partyId } } }),
        db.adventureRun.deleteMany({ where: { partyId } }),
        db.character.deleteMany({ where: { partyId } }),
        db.party.delete({ where: { id: partyId } }),
        db.user.deleteMany({ where: { id: { in: [ownerId, otherId] } } }),
      ]);
    }
  };
});

// Solo en la prueba de rollback. La segunda sentencia real encuentra cero filas.
function failRunClosure(counts: number[]) {
  return db.$extends({
    query: {
      combat: {
        async updateMany({ args, query }) {
          const result = await query(args);
          counts.push(result.count);
          return result;
        },
      },
      adventureRun: {
        async updateMany({ args, query }) {
          const result = await query({ ...args, where: { ...args.where, id: randomUUID() } });
          counts.push(result.count);
          return result;
        },
      },
    },
  });
}

async function start(rolls: number[], client?: ReturnType<typeof failRunClosure>) {
  const dice: DiceRoller = {
    roll(sides) {
      const value = rolls.shift();
      if (value === undefined) throw new Error(`Unexpected d${sides}`);
      return value;
    },
  };
  const builder = Test.createTestingModule({ imports: [CombatModule] })
    .overrideProvider(ServerDiceRoller)
    .useValue(dice);
  if (client) builder.overrideProvider(PrismaService).useValue({ client });
  const fixture = await builder.compile();
  const app = fixture.createNestApplication<INestApplication<Server>>();
  apps.add(app);
  configureApp(app);
  await app.init();
  const http = request(app.getHttpServer());
  return {
    http,
    repository: app.get(CombatRepository),
    async create(): Promise<CombatResponseDto> {
      const response = await http.post(route).expect(201);
      return response.body;
    },
    async stop() {
      await app.close();
      apps.delete(app);
    },
  };
}

function attack(targetId: string, expectedVersion = 0) {
  return {
    expectedVersion,
    action: { type: 'USE_ABILITY', abilityId: 'sword-strike', targetIds: [targetId] },
  };
}

function stored(id: string) {
  return db.combat.findUniqueOrThrow({ where: { id }, include: { adventureRun: true } });
}

it('persists a complete HTTP battle across app instances, then allows a fresh adventure', async () => {
  const original = await db.party.findUniqueOrThrow({
    where: { id: partyId },
    include: { characters: true },
  });
  const first = await start([...initiative, ...firstStrike]);
  await first.http.get(`${route}/active`).expect(204, '');
  const created = await first.create();
  const path = `${route}/${created.combatId}`;
  expect(created).toMatchObject({
    version: 0,
    status: 'ACTIVE',
    state: { activeCombatantId: 'p1' },
  });
  expect(created.events.map((event) => event.type)).toEqual([
    'INITIATIVE_ROLLED',
    'INITIATIVE_ROLLED',
    'INITIATIVE_ROLLED',
    'ROUND_STARTED',
    'TURN_STARTED',
  ]);
  const row = await stored(created.combatId);
  expect(row).toMatchObject({
    version: 0,
    status: 'ACTIVE',
    encounterIndex: 0,
    encounterId: 'goblin-patrol',
    adventureRun: {
      id: created.adventureRunId,
      partyId,
      adventureId: 'training-ground',
      contentVersion: '1.0.0',
      status: 'ACTIVE',
      finishedAt: null,
    },
  });
  const [type] = await db.$queryRaw<
    { kind: string }[]
  >`SELECT jsonb_typeof(snapshot) AS kind FROM combats WHERE id = ${created.combatId}::uuid`;
  expect(type.kind).toBe('object');
  const snapshot = combatSnapshotSchema.parse(row.snapshot);
  expect(snapshot.combatants['p1'].source).toMatchObject({
    characterId: original.characters[0].id,
  });
  expect(snapshot.initiativeOrder).toEqual(created.state.initiativeOrder);
  await first.http.get(path).expect(200, { ...created, events: [] });
  await first.http.post(route).send({}).expect(409, { code: 'ACTIVE_COMBAT_EXISTS' });
  await first.http
    .post(`${path}/actions`)
    .send(attack('p1'))
    .expect(422, { code: 'INVALID_TARGET' });
  expect(await stored(created.combatId)).toEqual(row);

  const applied: CombatResponseDto = (
    await first.http.post(`${path}/actions`).send(attack('e1')).expect(200)
  ).body;
  expect(applied).toMatchObject({
    version: 1,
    state: { round: 2, combatants: { e1: { currentHp: 0 } } },
  });
  expect(applied.events).toContainEqual(
    expect.objectContaining({ type: 'ATTACK_ROLLED', actorId: 'e2' }),
  );
  const checkpoint = await stored(created.combatId);
  expect(checkpoint.version).toBe(1);
  await first.stop();

  const remaining = [12, 4, ...initiative];
  const next = await start(remaining);
  await next.http.get(`${route}/active`).expect(200, { ...applied, events: [] });
  await next.http.get(path).expect(200, { ...applied, events: [] });
  await next.http
    .post(`${path}/actions`)
    .send(attack('e2'))
    .expect(409, { code: 'COMBAT_VERSION_CONFLICT' });
  expect(await stored(created.combatId)).toEqual(checkpoint);

  let current = applied;
  for (let i = 0; i < 5 && current.status === 'ACTIVE'; i++) {
    const action = current.availableActions.find((item) => item.type === 'USE_ABILITY');
    if (action?.type !== 'USE_ABILITY') throw new Error('No attack available');
    current = (
      await next.http
        .post(`${path}/actions`)
        .send({
          expectedVersion: current.version,
          action: { type: action.type, abilityId: action.abilityId, targetIds: action.targetIds },
        })
        .expect(200)
    ).body;
  }
  expect(current).toMatchObject({
    version: 2,
    status: 'VICTORY',
    availableActions: [],
    state: { phase: 'FINISHED', activeCombatantId: null },
  });
  expect(current.events.at(-1)).toEqual({ type: 'COMBAT_ENDED', outcome: 'VICTORY' });
  const final = await stored(created.combatId);
  expect(final).toMatchObject({
    version: 2,
    status: 'VICTORY',
    adventureRun: { status: 'COMPLETED', finishedAt: expect.any(Date) },
  });
  expect(combatSnapshotSchema.parse(final.snapshot).outcome).toBe('VICTORY');
  await next.http.get(`${route}/active`).expect(204, '');
  await next.http.get(path).expect(200, { ...current, events: [] });
  await next.http
    .post(`${path}/actions`)
    .send(attack('e2', 2))
    .expect(409, { code: 'COMBAT_ALREADY_FINISHED' });
  const fresh = await next.create();
  expect(fresh.combatId).not.toBe(created.combatId);
  expect(fresh.adventureRunId).not.toBe(created.adventureRunId);
  expect(fresh.version).toBe(0);
  expect(remaining).toEqual([]);
  expect(
    await db.party.findUniqueOrThrow({ where: { id: partyId }, include: { characters: true } }),
  ).toEqual(original);
});

it('closes both records on an opening defeat at version zero', async () => {
  const api = await start([1, 20, 19, 20, 6, 6]);
  const created = await api.create();
  expect(created).toMatchObject({ version: 0, status: 'DEFEAT', availableActions: [] });
  expect(await stored(created.combatId)).toMatchObject({
    status: 'DEFEAT',
    snapshot: { phase: 'FINISHED', outcome: 'DEFEAT' },
    adventureRun: { status: 'FAILED', finishedAt: expect.any(Date) },
  });
  await api.http.get(`${route}/active`).expect(204, '');
});

it('hides another user’s combat even when the submitted version is stale', async () => {
  const api = await start([...initiative]);
  const { combatId } = await api.create();
  const original = await stored(combatId);
  vi.stubEnv('DEV_USERNAME', otherId);
  await api.http.get(`${route}/active`).expect(404, { code: 'PARTY_NOT_FOUND' });
  await api.http.post(route).expect(404, { code: 'PARTY_NOT_FOUND' });
  const path = `${route}/${combatId}`;
  await api.http.get(path).expect(404, { code: 'COMBAT_NOT_FOUND' });
  await api.http
    .post(`${path}/actions`)
    .send(attack('e1', 42))
    .expect(404, { code: 'COMBAT_NOT_FOUND' });
  expect(await stored(combatId)).toEqual(original);
});

it.each([
  ['corrupt', 'INVALID_COMBAT_SNAPSHOT'],
  ['version', 'UNSUPPORTED_SNAPSHOT_VERSION'],
  ['content', 'CONTENT_VERSION_NOT_FOUND'],
] as const)('rejects %s errors without rewriting stored data', async (kind, code) => {
  const diagnostic = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  const api = await start([...initiative]);
  const { combatId, adventureRunId } = await api.create();
  if (kind === 'content') {
    await db.adventureRun.update({
      where: { id: adventureRunId },
      data: { contentVersion: 'test-unknown' },
    });
  } else {
    const snapshot = combatSnapshotSchema.parse((await stored(combatId)).snapshot);
    const invalid = kind === 'version' ? { schemaVersion: 99 } : { turnIndex: -1 };
    await db.combat.update({
      where: { id: combatId },
      data: { snapshot: { ...snapshot, ...invalid } },
    });
  }
  const original = await stored(combatId);
  const path = `${route}/${combatId}`;
  await api.http.get(path).expect(500, { code });
  await api.http.get(`${route}/active`).expect(500, { code });
  await api.http.post(`${path}/actions`).send(attack('e1')).expect(500, { code });
  expect(diagnostic).toHaveBeenCalledWith(expect.stringContaining(combatId), 'CombatService');
  expect(JSON.stringify(diagnostic.mock.calls)).not.toContain('combatants');
  expect(await stored(combatId)).toEqual(original);
});

it('rejects a victory column paired with an active snapshot', async () => {
  vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  const api = await start([...initiative]);
  const { combatId } = await api.create();
  await db.combat.update({ where: { id: combatId }, data: { status: 'VICTORY' } });
  await api.http.get(`${route}/${combatId}`).expect(500, { code: 'INVALID_COMBAT_SNAPSHOT' });
});

it('rolls back the new adventure if PostgreSQL rejects the encounter insert', async () => {
  const api = await start([...initiative]);
  const create = api.repository.create.bind(api.repository);
  // El identificador demasiado largo falla en el segundo INSERT, después de crear la aventura.
  vi.spyOn(api.repository, 'create').mockImplementation((input) =>
    create({ ...input, encounterId: 'x'.repeat(101) }),
  );
  await api.http.post(route).expect(500, { code: 'INTERNAL_SERVER_ERROR' });
  expect(await db.adventureRun.count({ where: { partyId } })).toBe(0);
});

it('rolls back the winning action when the second conditional write affects zero rows', async () => {
  const counts: number[] = [];
  const api = await start([...initiative, ...firstStrike, 12, 4], failRunClosure(counts));
  const { combatId } = await api.create();
  const path = `${route}/${combatId}/actions`;
  await api.http.post(path).send(attack('e1')).expect(200);
  const checkpoint = await stored(combatId);
  counts.length = 0;
  await api.http.post(path).send(attack('e2', 1)).expect(409, { code: 'COMBAT_VERSION_CONFLICT' });
  expect(counts).toEqual([1, 0]);
  expect(await stored(combatId)).toEqual(checkpoint);
});

// Ambas peticiones ya leyeron la misma versión antes de dejar pasar la primera escritura.
function rendezvous() {
  let release: (() => void) | undefined;
  return async () => {
    if (release) return release();
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Missing competing request')), 3000);
      release = () => {
        clearTimeout(timeout);
        resolve();
      };
    });
  };
}

it('commits exactly one of two attacks submitted against the same snapshot', async () => {
  const first = await start([...initiative, ...firstStrike]);
  const second = await start([...firstStrike]);
  const created = await first.create();
  const bothReady = rendezvous();
  const clients = [first, second];
  const writes = clients.map(({ repository }) => {
    const save = repository.save.bind(repository);
    return vi.spyOn(repository, 'save').mockImplementation(async (input) => {
      await bothReady();
      return save(input);
    });
  });
  const responses = await Promise.all(
    clients.map(({ http }, index) =>
      http
        .post(`${route}/${created.combatId}/actions`)
        .send(attack(`e${index + 1}`, created.version)),
    ),
  );
  expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
  const winnerIndex = responses.findIndex((response) => response.status === 200);
  const winner: CombatResponseDto = responses[winnerIndex].body;
  expect(responses[1 - winnerIndex].body).toEqual({ code: 'COMBAT_VERSION_CONFLICT' });
  expect(writes.map((write) => write.mock.calls.map(([input]) => input.expectedVersion))).toEqual([
    [0],
    [0],
  ]);
  const row = await stored(created.combatId);
  expect(row).toMatchObject({ version: 1, status: 'ACTIVE', adventureRun: { status: 'ACTIVE' } });
  const snapshot = combatSnapshotSchema.parse(row.snapshot);
  expect(snapshot).toEqual(writes[winnerIndex].mock.calls[0][0].snapshot);
  expect(snapshot).not.toEqual(writes[1 - winnerIndex].mock.calls[0][0].snapshot);
  await first.http.get(`${route}/${created.combatId}`).expect(200, { ...winner, events: [] });
  console.log('Concurrencia de acciones', {
    initialVersion: created.version,
    statuses: responses.map((response) => response.status),
    version: row.version,
    target: `e${winnerIndex + 1}`,
    phase: snapshot.phase,
    round: snapshot.round,
    hp: Object.values(snapshot.combatants).map(({ id, currentHp }) => [id, currentHp]),
    zod: true,
  });
});

it('allows exactly one concurrent creation and leaves no orphan adventure', async () => {
  const clients = await Promise.all([start([...initiative]), start([...initiative])]);
  const bothReady = rendezvous();
  for (const { repository } of clients) {
    const create = repository.create.bind(repository);
    vi.spyOn(repository, 'create').mockImplementation(async (input) => {
      await bothReady();
      return create(input);
    });
  }
  const responses = await Promise.all(clients.map(({ http }) => http.post(route).send({})));
  expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
  expect(responses.find((response) => response.status === 409)?.body).toEqual({
    code: 'ACTIVE_COMBAT_EXISTS',
  });
  const created: CombatResponseDto = responses.find((response) => response.status === 201)?.body;
  expect(
    await db.adventureRun.findMany({ where: { partyId }, select: { id: true, status: true } }),
  ).toEqual([{ id: created.adventureRunId, status: 'ACTIVE' }]);
  expect(
    await db.combat.findMany({
      where: { adventureRun: { partyId } },
      select: { id: true, status: true, version: true },
    }),
  ).toEqual([{ id: created.combatId, status: 'ACTIVE', version: 0 }]);
});
