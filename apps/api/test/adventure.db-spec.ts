import { createHash, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { combatSnapshotSchema } from '@rpg/engine';
import { expect, it, vi } from 'vitest';
import { devCharacters } from '../prisma/development-data.js';
import type {
  AdventureRunResponseDto,
  EncounterResponseDto,
} from '../src/modules/adventures/dto/adventure-response.dto.js';
import type { CombatResponseDto } from '../src/modules/combat/dto/combat-response.dto.js';
import type { PartyResponseDto } from '../src/modules/party/dto/party-response.dto.js';
import { checkProgression, reconcileParty } from '../src/modules/progression/reconciliation.js';
import {
  balances,
  ledger,
  lethal,
  ordinary,
  prepareReward,
  reachChief,
  strike,
} from './reward.fixture.js';
import {
  attack,
  classicOwner,
  db,
  failEncounterInsert,
  failRunClosure,
  firstStrike,
  initiative,
  otherId,
  partyId,
  rendezvous,
  route,
  start,
  stored,
} from './combat.fixture.js';

const runs = '/api/adventure-runs';
const hideout = { adventureId: 'goblin-hideout' };
const conflict = { code: 'ADVENTURE_STATE_CONFLICT' };
const patrol = [...initiative, ...firstStrike, 12, 4];
const preview = { gold: 25, xpPerCharacter: 100 };
const pendingReward = { rewardPreview: preview, grantedRewards: null };
const noReward = { rewardPreview: null, grantedRewards: null };
type Client = Awaited<ReturnType<typeof start>>;

function decision(combat: CombatResponseDto) {
  return { expectedLastCombatId: combat.combatId, expectedCombatVersion: combat.version };
}

async function begin({ http }: Client): Promise<EncounterResponseDto> {
  const response = await http.post(runs).send(hideout).expect(201);
  return response.body;
}

async function act(
  { http }: Client,
  combat: CombatResponseDto,
  abilityId: string,
  ...targetIds: string[]
): Promise<CombatResponseDto> {
  const response = await http
    .post(`${route}/${combat.combatId}/actions`)
    .send({
      expectedVersion: combat.version,
      action: { type: 'USE_ABILITY', abilityId, targetIds },
    })
    .expect(200);
  return response.body;
}

async function winPatrol(client: Client): Promise<CombatResponseDto> {
  const { combat } = await begin(client);
  const first = await act(client, combat, 'sword-strike', 'e1');
  const victory = await act(client, first, 'sword-strike', 'e2');
  expect(victory).toMatchObject({ status: 'VICTORY', version: 2, runPhase: 'BETWEEN_ENCOUNTERS' });
  return victory;
}

function advance({ http }: Client, combat: CombatResponseDto) {
  return http.post(`${runs}/${combat.adventureRunId}/continue`).send(decision(combat));
}

function abandon({ http }: Client, combat: CombatResponseDto) {
  return http.post(`${runs}/${combat.adventureRunId}/abandon`).send(decision(combat));
}

function history() {
  return db.adventureRun.findMany({
    where: { partyId },
    include: { combats: { orderBy: { encounterIndex: 'asc' } } },
  });
}

function persistentParty() {
  return db.party.findUniqueOrThrow({
    where: { id: partyId },
    include: { characters: { orderBy: { partySlot: 'asc' } } },
  });
}

type Party = Awaited<ReturnType<typeof persistentParty>>;

async function expectNoReward(original: Party) {
  expect(await persistentParty()).toEqual(original);
  expect(await db.adventureReward.count({ where: { adventureRun: { partyId } } })).toBe(0);
}

function credited(party: Party, times = 1) {
  return {
    ...party,
    updatedAt: expect.any(Date),
    gold: party.gold + times * 25,
    characters: party.characters.map((character) =>
      character.partySlot === null
        ? character
        : {
            ...character,
            updatedAt: expect.any(Date),
            experience: character.experience + times * 100,
          },
    ),
  };
}

async function expectReceipt(run: AdventureRunResponseDto, roster: Party['characters']) {
  const entries = roster.map(({ id, name }) => ({ characterId: id, characterName: name, xp: 100 }));
  const receipt = await db.adventureReward.findUniqueOrThrow({ where: { adventureRunId: run.id } });
  expect(receipt).toEqual({
    adventureRunId: run.id,
    gold: 25,
    experienceGrants: { schemaVersion: 1, entries },
    grantedAt: expect.any(Date),
  });
  expect(run.rewardPreview).toEqual(preview);
  expect(run.grantedRewards).toEqual({
    gold: 25,
    experienceGrants: entries,
    grantedAt: receipt.grantedAt.toISOString(),
  });
}

async function pendingParty() {
  await db.character.updateMany({ where: { partyId }, data: { experience: 400 } });
  return persistentParty();
}

function promoted(party: Party) {
  return {
    ...party,
    characters: party.characters.map((hero, index) => ({
      ...hero,
      updatedAt: expect.any(Date),
      level: 2,
      maxHp: [20, 17, 14][index],
    })),
  };
}

async function reconcileDuringAdventure(
  client: Client,
  combat: CombatResponseDto,
  original: Party,
) {
  const { http } = client;
  const runUrl = runs + '/' + combat.adventureRunId;
  const combatUrl = route + '/' + combat.combatId;
  const run: AdventureRunResponseDto = (await http.get(runUrl).expect(200)).body;
  const before = await history();
  const fingerprint = (rows: typeof before) =>
    createHash('sha256').update(JSON.stringify(rows)).digest('hex');
  const originalHash = fingerprint(before);
  expect(before[0].combats).toHaveLength(1);
  const row = before[0].combats[0];
  expect(row.version).toBe(combat.version);
  expect(combatSnapshotSchema.parse(row.snapshot)).toMatchObject({
    schemaVersion: 1,
    phase: combat.runPhase === 'IN_COMBAT' ? 'AWAITING_ACTION' : 'FINISHED',
    combatants: {
      p1: { level: 1, maxHp: 12, currentHp: 12, resources: {} },
      p2: {
        level: 1,
        maxHp: 10,
        currentHp: 6,
        resources: { spell_slot_1: { current: 1, max: 2 } },
      },
      p3: { level: 1, maxHp: 8, currentHp: 0, resources: { spell_slot_1: { current: 0, max: 2 } } },
    },
  });
  const report = await checkProgression(db, classicOwner);
  expect(report.characters).toHaveLength(3);
  expect(report.characters.map((hero) => hero.status)).toEqual(['PENDING', 'PENDING', 'PENDING']);
  await expectNoReward(original);
  expect(await history()).toEqual(before);
  const [{ database }] = await db.$queryRaw<
    { database: string }[]
  >`SELECT current_database() AS database`;
  expect(report.database).toBe(database);
  expect(await reconcileParty(db, classicOwner, database)).toMatchObject({
    updated: 3,
    skipped: 0,
  });
  const current = await persistentParty();
  expect(current).toEqual(promoted(original));
  await http.get(runUrl).expect(200, run);
  await http.get(runs + '/active').expect(200, run);
  await http.get(combatUrl).expect(200, { ...combat, events: [] });
  if (combat.runPhase === 'IN_COMBAT')
    await http.get(route + '/active').expect(200, { ...combat, events: [] });
  const after = await history();
  expect(after).toEqual(before);
  expect(fingerprint(after)).toBe(originalHash);
  await expectNoReward(current);
  return current;
}

async function playWornAdventure(progression?: 'IN_COMBAT' | 'BETWEEN_ENCOUNTERS' | 'ON_VICTORY') {
  await db.character.createMany({
    data: devCharacters.slice(1).map((caster) => ({ ...caster, id: randomUUID(), partyId })),
  });
  const original = progression ? await pendingParty() : await persistentParty();
  let permanent = original;
  // Dos explosiones débiles gastan ambos espacios de Aldren. Lyra lo cura una vez.
  // El siguiente crítico derriba al mago y el otro goblin hiere a Lyra.
  const weakBlast = [20, 20, 1, 1];
  const first = await start([
    14,
    12,
    20,
    19,
    18, // Iniciativa
    ...weakBlast,
    16,
    3,
    1, // Un mordisco y un fallo
    1, // Curación
    ...weakBlast,
    20,
    6,
    6,
    17,
    3, // Dos mordiscos
    12,
    4,
    20,
    4,
    4, // Espadazos
  ]);
  const { run, combat } = await begin(first);
  const url = runs + '/' + run.id;
  expect(run).toMatchObject({
    ...hideout,
    ...pendingReward,
    status: 'ACTIVE',
    runPhase: 'IN_COMBAT',
    contentVersion: '1.1.0',
    totalEncounters: 2,
    completedEncounters: 0,
    activeCombatId: combat.combatId,
    lastCombat: { id: combat.combatId, version: 0, encounterIndex: 0 },
    operations: expect.arrayContaining(['RESUME_COMBAT', 'ABANDON']),
  });
  await first.http.get(runs + '/active').expect(200, run);
  await first.http.get(url).expect(200, run);
  await first.http.get(route + '/active').expect(200, { ...combat, events: [] });
  await first.http.post(runs).send(hideout).expect(409, { code: 'ACTIVE_ADVENTURE_EXISTS' });
  await first.http.post(route).expect(409, { code: 'ACTIVE_COMBAT_EXISTS' });
  await advance(first, combat).expect(409, conflict);
  const hurt = await act(first, combat, 'arcane-blast');
  const pass: CombatResponseDto = (
    await first.http
      .post(`${route}/${combat.combatId}/actions`)
      .send({ expectedVersion: hurt.version, action: { type: 'END_TURN' } })
      .expect(200)
  ).body;
  const healed = await act(first, pass, 'heal', 'p3');
  const fallen = await act(first, healed, 'arcane-blast');
  if (progression === 'IN_COMBAT') {
    expect(fallen).toMatchObject({ runPhase: 'IN_COMBAT', version: 4 });
    permanent = await reconcileDuringAdventure(first, fallen, original);
  }
  const firstHit = await act(first, fallen, 'sword-strike', 'e1');
  const victory = await act(first, firstHit, 'sword-strike', 'e2');
  expect(victory).toMatchObject({
    version: 6,
    status: 'VICTORY',
    runPhase: 'BETWEEN_ENCOUNTERS',
    isLastCombat: true,
  });
  const checkpoint = await db.combat.findUniqueOrThrow({ where: { id: combat.combatId } });
  if (progression === 'BETWEEN_ENCOUNTERS')
    permanent = await reconcileDuringAdventure(first, victory, original);
  await first.stop();

  // El goblin superviviente actúa después de Ada y derriba a Aldren antes del golpe final.
  const ordered = [20, 15, 12, 8, 7];
  const next = await start([20, 15, 12, 8, 16, ...ordinary, 20, 6, 6, ...lethal, ...ordered]);
  await next.http.get(route + '/active').expect(204, '');
  await next.http.post(route).expect(409, { code: 'ACTIVE_ADVENTURE_EXISTS' });
  const between: AdventureRunResponseDto = (await next.http.get(runs + '/active').expect(200)).body;
  expect(between).toMatchObject({
    ...pendingReward,
    id: run.id,
    status: 'ACTIVE',
    runPhase: 'BETWEEN_ENCOUNTERS',
    completedEncounters: 1,
    activeCombatId: null,
    finishedAt: null,
    lastCombat: { id: victory.combatId, status: 'VICTORY', version: 6 },
    nextEncounter: { id: 'goblin-chief' },
    operations: expect.arrayContaining(['CONTINUE', 'ABANDON']),
  });
  expect(between.party).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: 'Lyra',
        currentHp: 6,
        nextHp: 6,
        resources: { spell_slot_1: { current: 1, max: 2 } },
      }),
      expect.objectContaining({
        name: 'Aldren',
        currentHp: 0,
        nextHp: 1,
        resources: { spell_slot_1: { current: 0, max: 2 } },
      }),
    ]),
  );
  await next.http.get(url).expect(200, between);
  await expectNoReward(permanent);
  await advance(next, combat).expect(409, conflict);
  await abandon(next, combat).expect(409, conflict);
  const second: EncounterResponseDto = (await advance(next, victory).expect(201)).body;
  expect(second.run).toMatchObject({
    ...pendingReward,
    id: run.id,
    runPhase: 'IN_COMBAT',
    activeCombatId: second.combat.combatId,
    completedEncounters: 1,
  });
  expect(second.combat).toMatchObject({
    adventureRunId: run.id,
    encounterIndex: 1,
    version: 0,
    encounter: { id: 'goblin-chief' },
    state: {
      round: 1,
      activeCombatantId: 'p1',
      combatants: {
        p1: { level: 1, maxHp: 12, currentHp: 12, resources: {} },
        p2: {
          level: 1,
          maxHp: 10,
          currentHp: 6,
          resources: { spell_slot_1: { current: 1, max: 2 } },
        },
        p3: {
          level: 1,
          maxHp: 8,
          currentHp: 1,
          resources: { spell_slot_1: { current: 0, max: 2 } },
        },
        e1: { currentHp: 14, source: { enemyId: 'goblin-chief' } },
        e2: { currentHp: 7, source: { enemyId: 'goblin' } },
      },
    },
  });
  expect(second.combat.events.filter((e) => e.type === 'INITIATIVE_ROLLED')).toHaveLength(5);
  const snapshot = combatSnapshotSchema.parse((await stored(second.combat.combatId)).snapshot);
  original.characters.forEach((character, index) => {
    expect(snapshot.combatants['p' + (index + 1)].source).toMatchObject({
      characterId: character.id,
    });
  });
  await advance(next, victory).expect(409, conflict);
  await abandon(next, victory).expect(409, conflict);
  await next.http
    .get(route + '/' + combat.combatId)
    .expect(200, { ...victory, events: [], runPhase: 'IN_COMBAT', isLastCombat: false });
  const chief = await act(next, second.combat, 'sword-strike', 'e1');
  expect(chief.state.combatants['p3'].currentHp).toBe(0);
  const final = await act(next, chief, 'sword-strike', 'e2');
  expect(final).toMatchObject({
    status: 'VICTORY',
    runPhase: 'COMPLETED',
    version: 2,
    availableActions: [],
    state: { combatants: { p3: { currentHp: 0 } } },
  });
  expect(final.events.at(-1)).toEqual({ type: 'COMBAT_ENDED', outcome: 'VICTORY' });
  const completed: AdventureRunResponseDto = (await next.http.get(url).expect(200)).body;
  expect(completed).toMatchObject({
    id: run.id,
    status: 'COMPLETED',
    runPhase: 'COMPLETED',
    completedEncounters: 2,
    activeCombatId: null,
    finishedAt: expect.any(String),
    operations: ['VIEW_RESULT'],
  });
  await next.http.get(runs + '/active').expect(204, '');
  await next.http.get(route + '/active').expect(204, '');
  await advance(next, final).expect(409, conflict);
  await abandon(next, final).expect(409, conflict);
  expect(await db.combat.findUniqueOrThrow({ where: { id: combat.combatId } })).toEqual(checkpoint);
  await expectReceipt(completed, original.characters);
  const rewarded = credited(permanent);
  expect(await persistentParty()).toEqual(
    progression === 'ON_VICTORY' ? promoted(rewarded) : rewarded,
  );
  const fresh = await begin(next);
  expect(fresh.run.id).not.toBe(run.id);
  const level = progression ? 2 : 1;
  const slots = progression ? 3 : 2;
  const [fighter, cleric, wizard] = progression ? [20, 17, 14] : [12, 10, 8];
  expect(fresh.combat.state.combatants).toMatchObject({
    p1: { level, currentHp: fighter, maxHp: fighter, resources: {} },
    p2: {
      level,
      currentHp: cleric,
      maxHp: cleric,
      resources: { spell_slot_1: { current: slots, max: slots } },
    },
    p3: {
      level,
      currentHp: wizard,
      maxHp: wizard,
      resources: { spell_slot_1: { current: slots, max: slots } },
    },
  });
  await next.http.get(url).expect(200, completed);
  await next.http
    .get(route + '/' + combat.combatId)
    .expect(200, { ...victory, events: [], runPhase: 'COMPLETED', isLastCombat: false });
}

it('restores a worn party across connections, keeps the patrol intact and starts fresh after victory', () =>
  playWornAdventure());

it.each(['IN_COMBAT', 'BETWEEN_ENCOUNTERS'] as const)(
  'reconciles at 400 XP during %s and finishes with the original level and spent resources',
  (phase) => playWornAdventure(phase),
);

it('levels a fallen participant with pending XP exactly once at final victory', () =>
  playWornAdventure('ON_VICTORY'));

it('resumes version 1.0.0 across connections and completes it without current rewards', async () => {
  const original = await pendingParty();
  const first = await start([...initiative]);
  const { run, combat } = await begin(first);
  await first.stop();
  // Solo el intento sintético de este caso representa un guardado anterior a 7B.
  await db.adventureRun.update({
    where: { id: run.id, partyId },
    data: { contentVersion: '1.0.0' },
  });
  const client = await start([...firstStrike, 12, 4, ...initiative, ...ordinary, 1, 12, 4]);
  const url = runs + '/' + run.id;
  const legacy = { ...noReward, contentVersion: '1.0.0', id: run.id };
  await client.http.get(runs + '/active').expect(200, { ...run, ...legacy });
  const hit = await act(client, combat, 'sword-strike', 'e1');
  const victory = await act(client, hit, 'sword-strike', 'e2');
  const next: EncounterResponseDto = (await advance(client, victory).expect(201)).body;
  expect(next.run).toMatchObject({ ...legacy, runPhase: 'IN_COMBAT' });
  const chief = await act(client, next.combat, 'sword-strike', 'e1');
  const result = await act(client, chief, 'sword-strike', 'e2');
  expect(result.runPhase).toBe('COMPLETED');
  const saved = (await history())[0];
  expect(saved).toMatchObject({
    id: run.id,
    contentVersion: '1.0.0',
    status: 'COMPLETED',
    combats: [
      { status: 'VICTORY', version: 2 },
      { status: 'VICTORY', version: 2 },
    ],
  });
  const restored = await start([]);
  expect((await restored.http.get(url).expect(200)).body).toMatchObject({
    ...legacy,
    status: 'COMPLETED',
  });
  await expectNoReward(original);
});

it('credits each victory once and serves the original receipts after balances and names change', async () => {
  await db.character.updateMany({ where: { partyId, partySlot: 0 }, data: { experience: 225 } });
  const first = await prepareReward();
  const original = await balances();
  const roster = original.party.characters.slice(0, 3);
  const client = await start([...lethal, ...lethal]);
  const catalog = await client.http.get('/api/adventures').expect(200);
  expect(catalog.body).toEqual([
    expect.objectContaining({ adventureId: 'training-ground', rewardPreview: null }),
    expect.objectContaining({ ...hideout, rewardPreview: preview }),
  ]);
  const receipts: AdventureRunResponseDto[] = [];
  for (const index of [1, 2]) {
    const combat = index === 1 ? first : await reachChief();
    const final: CombatResponseDto = (await strike(client, combat).expect(200)).body;
    expect(final).toMatchObject({ status: 'VICTORY', version: 2, runPhase: 'COMPLETED' });
    expect(final).not.toHaveProperty('grantedRewards');
    expect(final.events.at(-1)).toEqual({ type: 'COMBAT_ENDED', outcome: 'VICTORY' });
    const url = runs + '/' + combat.adventureRunId;
    const completed: AdventureRunResponseDto = (await client.http.get(url).expect(200)).body;
    await expectReceipt(completed, roster);
    // Comparación independiente de la conversión timestamptz del adaptador.
    const [stored] = await db.$queryRaw<{ milliseconds: number }[]>`
      SELECT (extract(epoch FROM granted_at) * 1000)::double precision AS milliseconds
      FROM adventure_rewards WHERE adventure_run_id = ${completed.id}::uuid
    `;
    expect(completed.grantedRewards?.grantedAt).toBe(new Date(stored.milliseconds).toISOString());
    receipts.push(completed);
    const after = await ledger();
    expect(after.runs).toHaveLength(index);
    expect(after.runs.map((run) => run.reward?.adventureRunId)).toEqual(receipts.map((r) => r.id));
    expect(after.runs[index - 1]).toMatchObject({
      status: 'COMPLETED',
      combats: [
        { status: 'VICTORY', version: 2 },
        { status: 'VICTORY', version: 2 },
      ],
    });
    const expected = credited(original.party, index);
    // Ada empieza con 225 XP. Solo ella sube y conserva el máximo de la primera victoria.
    expect(after.party).toEqual({
      ...expected,
      characters: [
        { ...expected.characters[0], level: 2, maxHp: 20 },
        ...expected.characters.slice(1),
      ],
    });
    expect(after.otherParty).toEqual(original.otherParty);
    const party: PartyResponseDto = (
      await client.http.get('/api/party').expect(200).expect('Cache-Control', 'no-store')
    ).body;
    expect(party.gold).toBe(17 + 25 * index);
    expect(
      party.characters.map(({ id, experience, level }) => ({ id, experience, level })),
    ).toEqual(
      after.party.characters.map(({ id, experience, level }) => ({ id, experience, level })),
    );
    expect(party.characters[0].experience).toBe(225 + 100 * index);
    await strike(client, combat).expect(409, { code: 'COMBAT_VERSION_CONFLICT' });
    await client.http.get(url).expect(200, completed);
    await client.http.get(route + '/' + combat.combatId).expect(200, { ...final, events: [] });
    expect(await ledger()).toEqual(after);
  }
  expect(receipts[0].id).not.toBe(receipts[1].id);
  await db.character.update({
    where: { id: roster[1].id, partyId },
    data: { name: 'New name', partySlot: null },
  });
  const before = await ledger();
  const reopened = await start([]);
  for (const receipt of receipts)
    await reopened.http.get(runs + '/' + receipt.id).expect(200, receipt);
  vi.stubEnv('DEV_USERNAME', otherId);
  await reopened.http
    .get(runs + '/' + receipts[0].id)
    .expect(404, { code: 'ADVENTURE_RUN_NOT_FOUND' });
  expect(await ledger()).toEqual(before);
});

it('credits the original heroes even if a reserve takes a slot before the last hit', async () => {
  const combat = await prepareReward();
  const { party } = await balances();
  const [hero, cleric, wizard, reserve] = party.characters;
  await db.$transaction([
    db.character.update({ where: { id: wizard.id, partyId }, data: { partySlot: null } }),
    db.character.update({ where: { id: reserve.id, partyId }, data: { partySlot: 2 } }),
  ]);
  const client = await start([...lethal]);
  await strike(client, combat).expect(200);
  const result: AdventureRunResponseDto = (
    await client.http.get(runs + '/' + combat.adventureRunId).expect(200)
  ).body;
  await expectReceipt(result, [hero, cleric, wizard]);
  const current = await persistentParty();
  expect(current.characters.map(({ id, experience }) => [id, experience])).toEqual([
    [hero.id, 150],
    [cleric.id, 100],
    [reserve.id, 13],
    [wizard.id, 100],
  ]);
});

it.each([0, 1])(
  'closes the hideout on automatic defeat at encounter %i without another decision',
  async (index) => {
    const original = await pendingParty();
    const client = await start([...(index === 1 ? patrol : []), 1, 20, 19, 20, 6, 6]);
    const result: EncounterResponseDto =
      index === 0
        ? await begin(client)
        : (await advance(client, await winPatrol(client)).expect(201)).body;
    const { run, combat } = result;
    expect(combat).toMatchObject({
      status: 'DEFEAT',
      runPhase: 'FAILED',
      encounterIndex: index,
      version: 0,
      availableActions: [],
    });
    expect(run).toMatchObject({
      ...pendingReward,
      status: 'FAILED',
      runPhase: 'FAILED',
      completedEncounters: index,
      activeCombatId: null,
      finishedAt: expect.any(String),
    });
    expect(await stored(combat.combatId)).toMatchObject({
      status: 'DEFEAT',
      version: 0,
      adventureRun: { status: 'FAILED' },
    });
    await client.http.get(runs + '/' + run.id).expect(200, run);
    await client.http.get(runs + '/active').expect(204, '');
    await abandon(client, combat).expect(409, conflict);
    await advance(client, combat).expect(409, conflict);
    await expectNoReward(original);
  },
);

it.each(['training', 'patrol', 'chief'])(
  'abandons an active %s only once without touching the snapshot',
  async (stage) => {
    const original = await pendingParty();
    const client = await start([...(stage === 'chief' ? patrol : []), ...initiative]);
    const combat: CombatResponseDto =
      stage === 'training'
        ? await client.create()
        : stage === 'patrol'
          ? (await begin(client)).combat
          : (await advance(client, await winPatrol(client)).expect(201)).body.combat;
    const url = runs + '/' + combat.adventureRunId;
    const before = await stored(combat.combatId);
    const active: AdventureRunResponseDto = (await client.http.get(runs + '/active').expect(200))
      .body;
    expect(active.operations).toContain('ABANDON');
    expect(active.activeCombatId).toBe(combat.combatId);
    const run: AdventureRunResponseDto = (await abandon(client, combat).expect(200)).body;
    expect(run).toMatchObject({
      ...(stage === 'training' ? noReward : pendingReward),
      status: 'ABANDONED',
      runPhase: 'ABANDONED',
      activeCombatId: null,
      finishedAt: expect.any(String),
      lastCombat: { id: combat.combatId, status: 'ABANDONED', version: 1 },
    });
    const closed = await stored(combat.combatId);
    expect(closed).toMatchObject({
      status: 'ABANDONED',
      version: 1,
      snapshot: before.snapshot,
      adventureRun: { status: 'ABANDONED', finishedAt: expect.any(Date) },
    });
    await client.http.get(url).expect(200, run);
    await client.http.get(runs + '/active').expect(204, '');
    await client.http.get(route + '/active').expect(204, '');
    const previous: CombatResponseDto = (
      await client.http.get(route + '/' + combat.combatId).expect(200)
    ).body;
    expect(previous).toMatchObject({
      status: 'ABANDONED',
      runPhase: 'ABANDONED',
      availableActions: [],
      events: [],
      version: 1,
      state: { phase: 'AWAITING_ACTION', outcome: null },
    });
    await client.http
      .post(`${route}/${combat.combatId}/actions`)
      .send(attack('e1', 1))
      .expect(409, { code: 'COMBAT_ALREADY_FINISHED' });
    await abandon(client, combat).expect(409, conflict);
    await abandon(client, previous).expect(409, conflict);
    await advance(client, previous).expect(409, conflict);
    expect(await stored(combat.combatId)).toEqual(closed);
    await expectNoReward(original);
  },
);

it('abandons between encounters and preserves the entire victory including timestamps', async () => {
  const original = await pendingParty();
  const client = await start([...patrol]);
  const victory = await winPatrol(client);
  const before = await stored(victory.combatId);
  const run: AdventureRunResponseDto = (await abandon(client, victory).expect(200)).body;
  expect(run).toMatchObject({
    ...pendingReward,
    status: 'ABANDONED',
    completedEncounters: 1,
    activeCombatId: null,
    nextEncounter: null,
    lastCombat: { status: 'VICTORY', version: 2 },
  });
  const after = await stored(victory.combatId);
  expect(after).toEqual({
    ...before,
    adventureRun: { ...before.adventureRun, status: 'ABANDONED', finishedAt: expect.any(Date) },
  });
  await client.http
    .get(route + '/' + victory.combatId)
    .expect(200, { ...victory, events: [], runPhase: 'ABANDONED' });
  await abandon(client, victory).expect(409, conflict);
  await advance(client, victory).expect(409, conflict);
  expect(await stored(victory.combatId)).toEqual(after);
  await expectNoReward(original);
});

it('rejects economic fields in every decision without changing the open run', async () => {
  const combat = await prepareReward();
  const before = await ledger();
  const client = await start([]);
  const economic = { gold: 999, xp: 100, characterId: before.otherParty.characters[0].id };
  await client.http
    .post(runs)
    .send({ ...hideout, rewards: economic })
    .expect(400);
  await client.http.post(route).send(economic).expect(400);
  await client.http
    .post(`${route}/${combat.combatId}/actions`)
    .send({ ...attack('e2', combat.version), grantedRewards: economic })
    .expect(400);
  for (const operation of ['abandon', 'continue']) {
    await client.http
      .post(`${runs}/${combat.adventureRunId}/${operation}`)
      .send({ ...decision(combat), ...economic })
      .expect(400);
  }
  expect(await ledger()).toEqual(before);
});

it('rejects a receipt on an active run without exposing the inconsistency to a different owner', async () => {
  vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  const combat = await prepareReward();
  const client = await start([]);
  const url = runs + '/' + combat.adventureRunId;
  const participants = (await persistentParty()).characters.slice(0, 3);
  await db.adventureReward.create({
    data: {
      adventureRunId: combat.adventureRunId,
      gold: 25,
      experienceGrants: {
        schemaVersion: 1,
        entries: participants.map(({ id, name }) => ({
          characterId: id,
          characterName: name,
          xp: 100,
        })),
      },
    },
  });
  const before = await ledger();
  const error = { code: 'REWARD_STATE_INCONSISTENT' };
  await client.http.get(url).expect(500, error);
  await client.http.get(runs + '/active').expect(500, error);
  await strike(client, combat).expect(500, error);
  await abandon(client, combat).expect(500, error);
  vi.stubEnv('DEV_USERNAME', otherId);
  await client.http.get(url).expect(404, { code: 'ADVENTURE_RUN_NOT_FOUND' });
  await strike(client, combat).expect(404, { code: 'COMBAT_NOT_FOUND' });
  expect(await ledger()).toEqual(before);
});

it.each([
  'missing receipt',
  'wrong gold',
  'wrong XP',
  'reserve',
  'foreign hero',
  'omitted hero',
  'duplicate',
  'schema version',
  'malformed document',
] as const)('reports %s on a completed run without repairing or granting it', async (problem) => {
  const diagnostic = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  const combat = await prepareReward();
  const client = await start([...lethal]);
  await strike(client, combat).expect(200);
  const { party, otherParty } = await balances();
  const where = { adventureRunId: combat.adventureRunId };
  const entries = party.characters.slice(0, 3).map(({ id, name }) => ({
    characterId: id,
    characterName: name,
    xp: 100,
  }));
  let code = 'REWARD_STATE_INCONSISTENT';
  if (problem === 'missing receipt') {
    await db.adventureReward.delete({ where });
  } else {
    if (problem === 'wrong XP') entries[0].xp--;
    if (problem === 'reserve') entries[0].characterId = party.characters[3].id;
    if (problem === 'foreign hero') entries[0].characterId = otherParty.characters[0].id;
    if (problem === 'omitted hero') entries.pop();
    if (problem === 'duplicate') entries[0] = entries[1];
    if (['duplicate', 'schema version', 'malformed document'].includes(problem))
      code = 'INVALID_REWARD_RECEIPT';
    await db.adventureReward.update({
      where,
      data: {
        gold: problem === 'wrong gold' ? 26 : 25,
        experienceGrants: {
          schemaVersion: problem === 'schema version' ? 2 : 1,
          entries: problem === 'malformed document' ? 'not a list' : entries,
        },
      },
    });
  }
  const before = await ledger();
  await client.http.get(runs + '/' + combat.adventureRunId).expect(500, { code });
  await client.http.get(route + '/' + combat.combatId).expect(500, { code });
  expect(diagnostic).toHaveBeenCalled();
  expect(await ledger()).toEqual(before);
});

it('checks ownership before revealing a stale revision or run phase', async () => {
  const client = await start([...initiative]);
  const { run, combat } = await begin(client);
  const original = await history();
  vi.stubEnv('DEV_USERNAME', otherId);
  const missing = { code: 'ADVENTURE_RUN_NOT_FOUND' };
  await client.http.get(runs + '/' + run.id).expect(404, missing);
  const stale = { ...combat, version: 42 };
  await advance(client, stale).expect(404, missing);
  await abandon(client, stale).expect(404, missing);
  expect(await history()).toEqual(original);
});

it('rolls back a rejected second encounter insert, leaving the victory reusable', async () => {
  const errors: unknown[] = [];
  const client = await start([...patrol, ...initiative], failEncounterInsert(1, errors));
  const victory = await winPatrol(client);
  const before = await history();
  await advance(client, victory).expect(500, { code: 'INTERNAL_SERVER_ERROR' });
  expect(errors).toHaveLength(1);
  expect(await history()).toEqual(before);
  const next = await start([...initiative]);
  await advance(next, victory).expect(201);
  expect((await history())[0].combats).toHaveLength(2);
});

it('rolls back the abandoned combat if closing its run fails', async () => {
  const counts: number[] = [];
  const client = await start([...initiative], failRunClosure(counts));
  const { combat } = await begin(client);
  const before = await history();
  await abandon(client, combat).expect(409, conflict);
  expect(counts).toEqual([1, 0]);
  expect(await history()).toEqual(before);
  await client.http.get(route + '/active').expect(200, { ...combat, events: [] });
});

it('rejects an active attempt without encounters as an internal inconsistency', async () => {
  vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  const client = await start([]);
  const run = await db.adventureRun.create({
    data: { partyId, ...hideout, contentVersion: '1.0.0' },
  });
  await client.http.get(runs + '/' + run.id).expect(500);
  await client.http.get(runs + '/active').expect(500);
  expect(await history()).toEqual([{ ...run, combats: [] }]);
});

it.each(['gap', 'identity', 'enemy', 'earlier defeat'] as const)(
  'rejects a corrupt encounter sequence (%s) before writing',
  async (problem) => {
    vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
    const client = await start([...patrol, ...initiative]);
    const victory = await winPatrol(client);
    const { combat }: EncounterResponseDto = (await advance(client, victory).expect(201)).body;
    const where = { id: combat.combatId };
    if (problem === 'gap') {
      await db.combat.update({ where, data: { encounterIndex: 2 } });
    } else if (problem === 'earlier defeat') {
      await db.combat.update({ where: { id: victory.combatId }, data: { status: 'DEFEAT' } });
    } else {
      const snapshot = combatSnapshotSchema.parse((await stored(combat.combatId)).snapshot);
      if (problem === 'identity')
        snapshot.combatants['p1'].source = {
          type: 'CHARACTER',
          characterId: randomUUID(),
          classId: 'fighter',
        };
      else snapshot.combatants['e1'].source = { type: 'ENEMY', enemyId: 'goblin' };
      await db.combat.update({ where, data: { snapshot } });
    }
    const original = await history();
    await client.http.get(runs + '/' + combat.adventureRunId).expect(500);
    await client.http.get(route + '/' + combat.combatId).expect(500);
    await abandon(client, combat).expect(500);
    expect(await history()).toEqual(original);
  },
);

it('identifies each real PrismaPg unique index through P2002 and the nested SQLSTATE', async () => {
  const { run, combat } = await begin(await start([...initiative]));
  const before = await history();
  const unique = (modelName: string, index: string) => ({
    code: 'P2002',
    meta: {
      modelName,
      driverAdapterError: {
        cause: {
          kind: 'UniqueConstraintViolation',
          originalCode: '23505',
          constraint: { index },
        },
      },
    },
  });
  await expect(
    db.adventureRun.create({ data: { partyId, ...hideout, contentVersion: run.contentVersion } }),
  ).rejects.toMatchObject(unique('AdventureRun', 'adventure_runs_one_active_per_party'));
  const data = {
    adventureRunId: run.id,
    encounterId: combat.encounter.id,
    snapshot: combatSnapshotSchema.parse(before[0].combats[0].snapshot),
  };
  await expect(db.combat.create({ data: { ...data, encounterIndex: 1 } })).rejects.toMatchObject(
    unique('Combat', 'combats_one_active_per_adventure'),
  );
  await expect(
    db.combat.create({ data: { ...data, encounterIndex: 0, status: 'VICTORY' } }),
  ).rejects.toMatchObject(unique('Combat', 'combats_adventure_run_id_encounter_index_key'));
  const reward = {
    adventureRunId: run.id,
    gold: 25,
    experienceGrants: {
      schemaVersion: 1,
      entries: run.party.map(({ id, name }) => ({ characterId: id, characterName: name, xp: 100 })),
    },
  };
  // El intento temporal sigue activo. Ninguno de estos recibos debe quedar confirmado.
  await expect(
    db.$transaction(async (tx) => {
      const inserted = await tx.adventureReward.create({ data: reward });
      expect(inserted).toEqual({ ...reward, grantedAt: expect.any(Date) });
      await tx.adventureReward.create({ data: reward });
      throw new Error('Duplicate reward unexpectedly accepted');
    }),
  ).rejects.toMatchObject(unique('AdventureReward', 'adventure_rewards_pkey'));
  expect(await db.adventureReward.count({ where: { adventureRunId: run.id } })).toBe(0);
  expect(await history()).toEqual(before);
});

it('maps a real unique conflict after rollback if the preliminary active-run check misses it', async () => {
  const client = await start([...initiative, ...initiative, ...initiative]);
  await begin(client);
  const before = await history();
  // Conservamos el recuento vigente y omitimos solo la detección previa del intento activo.
  // Así las dos rutas llegan al INSERT y PostgreSQL rechaza el duplicado con 23505.
  const getParty = client.repository.getParty.bind(client.repository);
  vi.spyOn(client.repository, 'getParty').mockImplementation(async (userId) => {
    const party = await getParty(userId);
    return party && { ...party, adventureRuns: [] };
  });
  await client.http.post(runs).send(hideout).expect(409, { code: 'ACTIVE_ADVENTURE_EXISTS' });
  await client.http.post(route).expect(409, { code: 'ACTIVE_COMBAT_EXISTS' });
  expect(await history()).toEqual(before);
});

const raceContracts = {
  training: [201, 'ACTIVE_COMBAT_EXISTS'],
  create: [201, 'ACTIVE_ADVENTURE_EXISTS'],
  save: [200, 'COMBAT_VERSION_CONFLICT'],
  continue: [201, 'ADVENTURE_STATE_CONFLICT'],
  abandon: [200, 'ADVENTURE_STATE_CONFLICT'],
} as const;
type Operation = keyof typeof raceContracts;

// Cada participante usa su propia aplicación y su propio cliente Prisma.
// La barrera se coloca después de leer y calcular, antes de pedir el bloqueo.
async function compete(
  first: Client,
  second: Client,
  left: Operation,
  right: Operation,
  combat?: CombatResponseDto,
) {
  const ready = vi.fn(rendezvous());
  function synchronized<Input, Output>(write: (input: Input) => Promise<Output>) {
    return async (input: Input) => {
      await ready();
      return write(input);
    };
  }
  function send({ repository, adventures, http }: Client, op: Operation) {
    if (op === 'training' || op === 'create') {
      const insert = synchronized(repository.create.bind(repository));
      vi.spyOn(repository, 'create').mockImplementation(insert);
      return op === 'training' ? http.post(route) : http.post(runs).send(hideout);
    }
    if (!combat) throw new Error('Expected a combat');
    if (op === 'save') {
      const save = synchronized(repository.save.bind(repository));
      vi.spyOn(repository, 'save').mockImplementation(save);
      return http.post(`${route}/${combat.combatId}/actions`).send(attack('e1', combat.version));
    }
    if (op === 'continue') {
      const proceed = synchronized(adventures.continue.bind(adventures));
      vi.spyOn(adventures, 'continue').mockImplementation(proceed);
    } else {
      const leave = synchronized(adventures.abandon.bind(adventures));
      vi.spyOn(adventures, 'abandon').mockImplementation(leave);
    }
    return http.post(`${runs}/${combat.adventureRunId}/${op}`).send(decision(combat));
  }
  const responses = await Promise.all([send(first, left), send(second, right)]);
  expect(ready).toHaveBeenCalledTimes(2);
  const winner = responses.findIndex((r) => r.status === 200 || r.status === 201);
  expect(winner).toBeGreaterThanOrEqual(0);
  const loser = responses[1 - winner];
  const [success, failed] = winner === 0 ? [left, right] : [right, left];
  expect(responses[winner].status).toBe(raceContracts[success][0]);
  expect(loser.status).toBe(409);
  expect(loser.body).toEqual({ code: raceContracts[failed][1] });

  // NOWAIT también detecta una transacción perdedora que haya retenido sus bloqueos.
  const locked = await db.$queryRaw<{ id: string }[]>`
    SELECT c.id FROM parties p
    JOIN adventure_runs r ON r.party_id = p.id
    JOIN combats c ON c.adventure_run_id = r.id
    WHERE p.id = ${partyId}::uuid FOR UPDATE OF p, r, c NOWAIT
  `;
  const attempts = await history();
  expect(attempts).toHaveLength(1);
  const [run] = attempts;
  expect(locked.map((row) => row.id).sort()).toEqual(run.combats.map((c) => c.id).sort());
  return { run, success, reply: responses[winner] };
}

it.each(['create', 'training'] as const)(
  'creates one run for simultaneous starts against %s',
  async (op) => {
    const first = await start([...initiative]);
    const second = await start([...initiative]);
    const { run, reply } = await compete(first, second, op, 'create');
    const result: CombatResponseDto | EncounterResponseDto = reply.body;
    const created = 'combat' in result ? result.combat : result;
    expect(run.id).toBe(created.adventureRunId);
    expect(run.status).toBe('ACTIVE');
    expect(run.adventureId).toBe(created.adventureId);
    expect(run.combats).toEqual([
      expect.objectContaining({
        id: created.combatId,
        encounterIndex: 0,
        status: 'ACTIVE',
        version: 0,
      }),
    ]);
  },
);

it('creates only one run when both simultaneous starts would end in immediate defeat', async () => {
  const defeat = [1, 20, 19, 20, 6, 6];
  const first = await start([...defeat]);
  const second = await start([...defeat]);
  const { run, reply } = await compete(first, second, 'create', 'create');
  const created: EncounterResponseDto = reply.body;
  expect(run).toMatchObject({
    id: created.run.id,
    status: 'FAILED',
    finishedAt: expect.any(Date),
    combats: [{ id: created.combat.combatId, status: 'DEFEAT', encounterIndex: 0, version: 0 }],
  });
  await first.http.get(runs + '/active').expect(204, '');
  const fresh = await begin(await start([...initiative]));
  expect(fresh.run.id).not.toBe(run.id);
  expect(fresh.run.status).toBe('ACTIVE');
  expect(await history()).toHaveLength(2);
});

it.each(['continue', 'abandon'] as const)(
  'serializes continue against %s on the same victory',
  async (op) => {
    const first = await start([...patrol, ...initiative]);
    const second = await start([...initiative]);
    const victory = await winPatrol(first);
    const [before] = await history();
    const { run, success, reply } = await compete(first, second, 'continue', op, victory);
    expect(run.combats[0]).toEqual(before.combats[0]);
    if (success === 'continue') {
      const created: EncounterResponseDto = reply.body;
      expect(run.status).toBe('ACTIVE');
      expect(run.combats).toHaveLength(2);
      expect(run.combats[1]).toMatchObject({
        id: created.combat.combatId,
        encounterIndex: 1,
        status: 'ACTIVE',
        version: 0,
      });
      await first.http.get(runs + '/active').expect(200, created.run);
    } else {
      expect(run).toMatchObject({ status: 'ABANDONED', finishedAt: expect.any(Date) });
      expect(run.combats).toHaveLength(1);
      await first.http.get(runs + '/active').expect(204, '');
    }
  },
);

it.each(['save', 'abandon'] as const)(
  'serializes %s against abandonment on the same active revision',
  async (op) => {
    const first = await start([...initiative, ...firstStrike]);
    const second = await start([]);
    const { combat } = await begin(first);
    const original = await stored(combat.combatId);
    const { run, success, reply } = await compete(first, second, op, 'abandon', combat);
    expect(run.combats).toHaveLength(1);
    const [row] = run.combats;
    expect(row.version).toBe(1);
    if (success === 'save') {
      const applied: CombatResponseDto = reply.body;
      expect(run.status).toBe('ACTIVE');
      expect(row.status).toBe('ACTIVE');
      expect(combatSnapshotSchema.parse(row.snapshot).combatants['e1'].currentHp).toBe(0);
      await first.http.get(route + '/active').expect(200, { ...applied, events: [] });
    } else {
      expect(run).toMatchObject({ status: 'ABANDONED', finishedAt: expect.any(Date) });
      expect(row.status).toBe('ABANDONED');
      expect(row.snapshot).toEqual(original.snapshot);
      await first.http.get(route + '/active').expect(204, '');
      await first.http.get(runs + '/' + run.id).expect(200, reply.body);
    }
  },
);
