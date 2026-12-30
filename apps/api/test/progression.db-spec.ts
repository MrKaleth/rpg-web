import { createHash } from 'node:crypto';
import { combatSnapshotSchema } from '@rpg/engine';
import { expect, it, vi } from 'vitest';
import type { EncounterResponseDto } from '../src/modules/adventures/dto/adventure-response.dto.js';
import * as combatState from '../src/modules/combat/combat-state.js';
import type { CombatResponseDto } from '../src/modules/combat/dto/combat-response.dto.js';
import { ContentService } from '../src/modules/content/content.service.js';
import { checkProgression, reconcileParty } from '../src/modules/progression/reconciliation.js';
import {
  attack,
  classicOwner,
  db,
  firstStrike,
  initiative,
  partyId,
  route,
  start,
} from './combat.fixture.js';
import { ledger, lethal, populateRewardParty, reachChief, strike } from './reward.fixture.js';

const runs = '/api/adventure-runs';
const hideout = { adventureId: 'goblin-hideout' };

async function databaseName() {
  const [row] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  return row.name;
}

async function setCharacter(partySlot: number | null, experience: number, maxHp?: number) {
  const updated = await db.character.updateMany({
    where: { partyId, partySlot },
    data: { experience, ...(maxHp === undefined ? {} : { level: 2, maxHp }) },
  });
  expect(updated.count).toBe(1);
}

// xmin permite distinguir una reescritura sin cambios incluso si los timestamps coinciden.
async function fingerprint() {
  const rows = await db.$queryRaw<{ id: string; revision: string }[]>`
    SELECT id, xmin::text AS revision FROM characters WHERE party_id = ${partyId}::uuid ORDER BY id
  `;
  return createHash('sha256')
    .update(JSON.stringify([rows, await ledger()]))
    .digest('hex');
}

it.each([
  {
    label: '0, 100, 200',
    before: [0, 100, 200],
    previousHp: [undefined, undefined, undefined],
    after: [
      [100, 1, 12],
      [200, 1, 10],
      [300, 2, 14],
    ],
  },
  {
    label: '250, 300, 1500',
    before: [250, 300, 1500],
    previousHp: [undefined, 17, 14],
    after: [
      [350, 2, 20],
      [400, 2, 17],
      [1600, 2, 14],
    ],
  },
  {
    label: '400 pending, 250, 299',
    before: [400, 250, 299],
    previousHp: [undefined, undefined, undefined],
    after: [
      [500, 2, 20],
      [350, 2, 17],
      [399, 2, 14],
    ],
  },
])(
  'awards 100 XP independently at $label XP while excluding the eligible reserve',
  async ({ before, previousHp, after }) => {
    await populateRewardParty();
    for (const [slot, xp] of before.entries()) await setCharacter(slot, xp, previousHp[slot]);
    await setCharacter(null, 400);
    const original = await ledger();
    const combat = await reachChief();
    const client = await start([...lethal]);
    const final: CombatResponseDto = (await strike(client, combat).expect(200)).body;
    expect(final.runPhase).toBe('COMPLETED');
    const saved = await ledger();
    expect(saved.otherParty).toEqual(original.otherParty);
    expect(saved.party).toEqual({
      ...original.party,
      gold: original.party.gold + 25,
      updatedAt: expect.any(Date),
      characters: original.party.characters.map((hero, index) => {
        if (hero.partySlot === null) return hero;
        const [experience, level, maxHp] = after[index];
        return { ...hero, experience, level, maxHp, updatedAt: expect.any(Date) };
      }),
    });
    expect(saved.runs).toHaveLength(1);
    expect(saved.runs[0]).toMatchObject({
      contentVersion: '1.1.0',
      status: 'COMPLETED',
      reward: {
        adventureRunId: combat.adventureRunId,
        gold: 25,
        experienceGrants: {
          schemaVersion: 1,
          entries: original.party.characters.slice(0, 3).map(({ id, name }) => ({
            characterId: id,
            characterName: name,
            xp: 100,
          })),
        },
      },
    });
    await strike(client, combat).expect(409, { code: 'COMBAT_VERSION_CONFLICT' });
    expect(await ledger()).toEqual(saved);
  },
);

it('checks and reconciles a fully current party without touching a row', async () => {
  await populateRewardParty();
  await setCharacter(1, 300, 17);
  const before = await fingerprint();
  const database = await databaseName();
  const report = await checkProgression(db, classicOwner);
  expect(report.database).toBe(database);
  expect(report.characters.map((hero) => hero.status)).toEqual(['OK', 'OK', 'OK', 'OK']);
  expect(await fingerprint()).toBe(before);
  expect(await reconcileParty(db, classicOwner, database)).toMatchObject({
    updated: 0,
    skipped: 4,
  });
  expect(await fingerprint()).toBe(before);
});

it('reconciles an active character and a reserve once while preserving a prior receipt', async () => {
  await populateRewardParty();
  const client = await start([...lethal]);
  const combat = await reachChief();
  await strike(client, combat).expect(200);
  const url = runs + '/' + combat.adventureRunId;
  const completed = (await client.http.get(url).expect(200)).body;
  await setCharacter(1, 400);
  await setCharacter(null, 900);
  const before = await ledger();
  const digest = await fingerprint();
  const database = await databaseName();
  const checked = await checkProgression(db, classicOwner);
  const [hero, caster, wizard, reserve] = before.party.characters;
  expect(checked.characters).toHaveLength(4);
  expect(checked.characters).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: hero.id, partyId, status: 'OK' }),
      expect.objectContaining({ id: caster.id, partyId, status: 'PENDING' }),
      expect.objectContaining({ id: wizard.id, partyId, status: 'OK' }),
      expect.objectContaining({ id: reserve.id, partyId, status: 'PENDING' }),
    ]),
  );
  const pending = await client.http
    .get('/api/party')
    .expect(200)
    .expect('Cache-Control', 'no-store');
  expect(pending.body.characters[1]).toMatchObject({
    id: caster.id,
    experience: 400,
    level: 1,
    maxHp: 10,
    resourceLimits: { spell_slot_1: 2 },
    progression: {
      isAtLevelCap: false,
      currentLevelExperience: 0,
      nextLevelExperience: 300,
      experienceToNextLevel: 0,
    },
  });
  expect(await fingerprint()).toBe(digest);

  expect(await reconcileParty(db, classicOwner, database)).toMatchObject({
    updated: 2,
    skipped: 2,
  });
  const after = await ledger();
  expect(after).toEqual({
    ...before,
    party: {
      ...before.party,
      characters: [
        hero,
        { ...caster, level: 2, maxHp: 17, updatedAt: expect.any(Date) },
        wizard,
        { ...reserve, level: 2, maxHp: 20, updatedAt: expect.any(Date) },
      ],
    },
  });
  const stable = await fingerprint();
  expect(stable).not.toBe(digest);
  for (let repetition = 0; repetition < 2; repetition++) {
    expect(await reconcileParty(db, classicOwner, database)).toMatchObject({
      updated: 0,
      skipped: 4,
    });
    expect(await fingerprint()).toBe(stable);
  }
  expect((await checkProgression(db, classicOwner)).characters.map((row) => row.status)).toEqual([
    'OK',
    'OK',
    'OK',
    'OK',
  ]);
  await client.http.get(url).expect(200, completed);
  expect(await fingerprint()).toBe(stable);

  const next = await reachChief();
  await strike(await start([...lethal]), next).expect(200);
  const rewarded = await ledger();
  expect(rewarded.runs).toHaveLength(2);
  expect(rewarded.runs[0]).toEqual(before.runs[0]);
  expect(rewarded.party.characters[1]).toEqual({
    ...after.party.characters[1],
    experience: 500,
    updatedAt: expect.any(Date),
  });
  expect(rewarded.party.characters[3]).toEqual(after.party.characters[3]);
  await client.http.get(url).expect(200, completed);
});

it('diagnoses an impossible level and rejects the whole party without downgrading anyone', async () => {
  await populateRewardParty();
  await setCharacter(0, 400);
  await setCharacter(1, 299, 17);
  const before = await fingerprint();
  const report = await checkProgression(db, classicOwner);
  const [pending, invalid] = (await ledger()).party.characters;
  expect(report.characters).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: pending.id, status: 'PENDING' }),
      expect.objectContaining({ id: invalid.id, status: 'INCONSISTENT' }),
    ]),
  );
  expect(await fingerprint()).toBe(before);
  await expect(reconcileParty(db, classicOwner, await databaseName())).rejects.toMatchObject({
    code: 'PROGRESSION_STATE_INCONSISTENT',
  });
  expect(await fingerprint()).toBe(before);
});

it('refuses reconciliation against a different database name before making any change', async () => {
  await populateRewardParty();
  await setCharacter(0, 400);
  const before = await fingerprint();
  await expect(reconcileParty(db, classicOwner, (await databaseName()) + '_wrong')).rejects.toThrow(
    'DATABASE_CONFIRMATION_REQUIRED',
  );
  expect(await fingerprint()).toBe(before);
});

it.each([1, 2])(
  'keeps permanent level %i stats and pending XP unchanged after training',
  async (level) => {
    await populateRewardParty();
    await setCharacter(0, 400, level === 2 ? 20 : undefined);
    await setCharacter(1, 400, level === 2 ? 17 : undefined);
    await setCharacter(2, 400, level === 2 ? 14 : undefined);
    const before = await ledger();
    const rolls = [20, 15, 12, 8, 7, ...lethal, ...lethal];
    const client = await start(rolls);
    const initial = await client.create();
    const slots = level === 1 ? 2 : 3;
    const [fighter, cleric, wizard] = level === 1 ? [12, 10, 8] : [20, 17, 14];
    expect(initial.state.combatants).toMatchObject({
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
    const hit = (await strike(client, initial).expect(200)).body;
    const end = (await strike(client, hit).expect(200)).body;
    expect(end).toMatchObject({ status: 'VICTORY', runPhase: 'COMPLETED' });
    expect(rolls).toEqual([]);
    const after = await ledger();
    expect(after.party).toEqual(before.party);
    expect(after.otherParty).toEqual(before.otherParty);
    expect(after.runs[0]).toMatchObject({
      adventureId: 'training-ground',
      contentVersion: '1.0.0',
      reward: null,
    });
  },
);

it.each([0, 1])(
  'grants the level in the same commit as an automatic victory opening encounter %i',
  async (index) => {
    await setCharacter(0, 200);
    const rolls = [...(index ? [...initiative, ...firstStrike, 12, 4] : []), ...initiative];
    const client = await start(rolls);
    let victory: CombatResponseDto | undefined;
    if (index === 0) {
      // Solo esta definición de prueba concluye en la patrulla.
      const definition = new ContentService().adventure(hideout.adventureId);
      vi.spyOn(ContentService.prototype, 'adventure').mockReturnValue({
        ...definition,
        encounters: definition.encounters.slice(0, 1),
      });
    } else {
      const first: EncounterResponseDto = (await client.http.post(runs).send(hideout).expect(201))
        .body;
      const actions = route + '/' + first.combat.combatId + '/actions';
      await client.http.post(actions).send(attack('e1')).expect(200);
      victory = (await client.http.post(actions).send(attack('e2', 1)).expect(200)).body;
      expect(victory).toMatchObject({ runPhase: 'BETWEEN_ENCOUNTERS' });
    }
    // El catálogo actual carece de daño automático aliado. Simulamos exclusivamente
    // el resultado del avance inicial, con el grupo y la iniciativa reales.
    const resolve = combatState.resolveTurn;
    vi.spyOn(combatState, 'resolveTurn').mockImplementationOnce((...args) => {
      const { snapshot, events } = resolve(...args);
      for (const actor of Object.values(snapshot.combatants)) {
        if (actor.side === 'ENEMY') actor.currentHp = 0;
        actor.actionEconomy.actions = 0;
      }
      return {
        snapshot: combatSnapshotSchema.parse({
          ...snapshot,
          phase: 'FINISHED',
          outcome: 'VICTORY',
        }),
        events: [...events, { type: 'COMBAT_ENDED', outcome: 'VICTORY' }],
      };
    });
    const response = victory
      ? await client.http
          .post(runs + '/' + victory.adventureRunId + '/continue')
          .send({
            expectedLastCombatId: victory.combatId,
            expectedCombatVersion: victory.version,
          })
          .expect(201)
      : await client.http.post(runs).send(hideout).expect(201);
    const { run, combat }: EncounterResponseDto = response.body;
    expect(rolls).toEqual([]);
    expect(combat).toMatchObject({
      encounterIndex: index,
      status: 'VICTORY',
      version: 0,
      state: { combatants: { p1: { level: 1, maxHp: 12 } } },
    });
    expect(run).toMatchObject({ runPhase: 'COMPLETED', grantedRewards: { gold: 25 } });
    await client.http.get(runs + '/' + run.id).expect(200, run);
    await client.http.get(route + '/' + combat.combatId).expect(200, { ...combat, events: [] });
    const saved = await db.party.findUniqueOrThrow({
      where: { id: partyId },
      include: { characters: true },
    });
    expect(saved).toMatchObject({
      gold: 42,
      characters: [{ experience: 300, level: 2, maxHp: 20 }],
    });
    expect(await db.adventureReward.count({ where: { adventureRunId: run.id } })).toBe(1);
  },
);
