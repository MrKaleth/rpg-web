import { describe, expect, it } from 'vitest';
import {
  advanceCombat,
  calculateLevelUp,
  combatSnapshotSchema,
  createCombat,
  effectiveArmorClass,
  executeAction,
  getAvailableActions,
  getClassResources,
  transitionParty,
  type CombatantInput,
  type CombatState,
} from '../src/index.js';
import { abilities, aldren, dario, goblin, lyra, skeleton } from './fixtures/combat.js';
import { deepFreeze, start, unwrap, use } from './helpers/combat.js';
import { SequenceDiceRoller } from './helpers/sequence-dice-roller.js';

function hero(template: CombatantInput, level: number): CombatantInput {
  const actor = structuredClone(template);
  // Las fichas históricas ya contienen los valores de nivel 1.
  if (level === 1) return actor;
  if (actor.source.type !== 'CHARACTER') throw new Error('Expected a character');
  const { classId } = actor.source;
  const upgrade = calculateLevelUp({
    classId,
    level: actor.level,
    experience: 300,
    maxHp: actor.maxHp,
    constitution: actor.attributes.constitution,
  });
  const limits = getClassResources(classId, upgrade.level);
  return {
    ...actor,
    level: upgrade.level,
    maxHp: upgrade.maxHp,
    currentHp: upgrade.maxHp,
    resources: Object.fromEntries(
      Object.entries(limits).map(([id, max]) => [id, { current: max, max }]),
    ),
  };
}

function recover(state: CombatState) {
  const snapshot = combatSnapshotSchema.parse(JSON.parse(JSON.stringify(state)));
  expect(snapshot.schemaVersion).toBe(1);
  expect(snapshot).toStrictEqual(state);
  return deepFreeze(snapshot);
}

describe.each([
  { level: 1, slots: 2, hp: [12, 10, 8] },
  { level: 2, slots: 3, hp: [20, 17, 14] },
])('level $level combat', ({ level, slots, hp }) => {
  it('keeps the same attributes, armor, proficiency, abilities, initiative and action budget', () => {
    const templates = [dario, lyra, aldren];
    const party = deepFreeze(templates.map((template) => hero(template, level)));
    const { state, context } = start([...party, goblin()], [15, 13, 11, 1]);
    const snapshot = recover(state);
    expect(snapshot.initiativeOrder).toEqual(['dario', 'lyra', 'aldren', 'goblin']);
    templates.forEach((base, index) => {
      expect(snapshot.combatants[base.id]).toStrictEqual({
        ...base,
        level,
        maxHp: hp[index],
        currentHp: hp[index],
        resources: index === 0 ? {} : { spell_slot_1: { current: slots, max: slots } },
        proficiencyBonus: 2,
        initiative: [16, 14, 13][index],
        effects: [],
        actionEconomy: { actions: index === 0 ? 1 : 0 },
      });
    });
    context.dice.assertExhausted();
  });

  it.each([
    { template: dario, ability: 'slash', damage: 8, sides: 8 },
    { template: aldren, ability: 'fireBolt', damage: 5, sides: 10 },
  ])('keeps the attack bonus and damage of $ability', ({ template, ability, damage, sides }) => {
    const { state } = start([hero(template, level), skeleton()], [18, 1]);
    const dice = new SequenceDiceRoller([
      { sides: 20, value: 8 },
      { sides, value: 5 },
    ]);
    const result = use(recover(state), { abilities, dice }, ability, 'skeleton');
    expect(result.events.find((event) => event.type === 'ATTACK_ROLLED')).toMatchObject({
      modifier: 5,
      total: 13,
      armorClass: 13,
      hit: true,
    });
    expect(result.events.find((event) => event.type === 'DAMAGE_DEALT')).toMatchObject({
      rolls: [5],
      amount: damage,
    });
    expect(result.state.combatants[template.id].actionEconomy.actions).toBe(0);
    dice.assertExhausted();
  });

  it.each([
    { template: lyra, abilityId: 'heal', targetIds: ['lyra'], rolls: [1, 1] },
    { template: aldren, abilityId: 'blast', targetIds: [], rolls: [10, 1, 1, 1] },
  ])(
    'resumes $abilityId deterministically until all slots have been spent',
    ({ template, abilityId, targetIds, rolls }) => {
      const caster = { ...hero(template, level), currentHp: 1 };
      const action = { type: 'USE_ABILITY', actorId: caster.id, abilityId, targetIds } as const;
      const battle = start([caster, skeleton()], [20, 1]);
      let state = battle.state;
      for (let remaining = slots; remaining > 0; remaining--) {
        const snapshot = recover(state);
        const context = { abilities, dice: new SequenceDiceRoller(rolls) };
        const replay = { abilities, dice: new SequenceDiceRoller(rolls) };
        expect(getAvailableActions(snapshot, replay)).toContainEqual(action);
        const cast = unwrap(executeAction(state, action, context));
        const resumed = unwrap(executeAction(snapshot, action, replay));
        expect(resumed).toStrictEqual(cast);
        expect(resumed.events.find((event) => event.type === 'RESOURCE_SPENT')).toMatchObject({
          amount: 1,
          remaining: remaining - 1,
        });
        if (abilityId === 'blast') {
          expect(
            resumed.events.find((event) => event.type === 'SAVING_THROW_ROLLED'),
          ).toMatchObject({
            dc: 13,
            total: 12,
            success: false,
          });
        }
        const next = unwrap(advanceCombat(resumed.state, replay));
        expect(next).toStrictEqual(unwrap(advanceCombat(cast.state, context)));
        state = next.state;
        expect(state.combatants[caster.id].resources).toStrictEqual({
          spell_slot_1: { current: remaining - 1, max: slots },
        });
        context.dice.assertExhausted();
        replay.dice.assertExhausted();
      }
      const empty = recover(state);
      expect(getAvailableActions(empty, battle.context)).not.toContainEqual(action);
      expect(executeAction(empty, action, battle.context)).toMatchObject({
        ok: false,
        error: { code: 'INSUFFICIENT_RESOURCES' },
      });
      battle.context.dice.assertExhausted();
    },
  );

  it('preserves historical profiles and spent slots but clears temporary bonuses on victory', () => {
    const cleric = { ...hero(lyra, level), currentHp: 5 };
    const fighter = { ...hero(dario, level), currentHp: 6 };
    const wizard = { ...hero(aldren, level), currentHp: 0 };
    cleric.resources['spell_slot_1'].current = 1;
    wizard.resources['spell_slot_1'].current = 0;
    const { state, context } = start(
      deepFreeze([cleric, fighter, wizard, goblin()]),
      [20, 15, 10, 1, 12, 4],
    );
    const protection = use(recover(state), context, 'protect', 'dario');
    expect(combatSnapshotSchema.safeParse(protection.state).success).toBe(false);
    const turn = recover(unwrap(advanceCombat(protection.state, context)).state);
    expect(effectiveArmorClass(turn.combatants['dario'])).toBe(18);
    const victory = recover(use(turn, context, 'slash', 'goblin').state);
    expect(victory).toMatchObject({ phase: 'FINISHED', outcome: 'VICTORY' });
    context.dice.assertExhausted();

    const result = transitionParty(victory);
    if (!result.ok) throw new Error(result.error.code);
    expect(result.players).toStrictEqual([{ ...wizard, currentHp: 1 }, fighter, cleric]);
    const next = start([...result.players, skeleton()], [20, 12, 7, 1]);
    const resumed = recover(next.state);
    expect(resumed).toMatchObject({
      round: 1,
      turnIndex: 0,
      phase: 'AWAITING_ACTION',
      outcome: null,
    });
    expect(effectiveArmorClass(resumed.combatants['dario'])).toBe(16);
    expect(resumed.combatants['aldren']).toMatchObject({
      ...wizard,
      currentHp: 1,
      actionEconomy: { actions: 1 },
    });
    expect(getAvailableActions(resumed, next.context)).toEqual([
      { type: 'USE_ABILITY', actorId: 'aldren', abilityId: 'fireBolt', targetIds: ['skeleton'] },
      { type: 'END_TURN', actorId: 'aldren' },
    ]);
    next.context.dice.assertExhausted();
  });

  it('persists decisions and defeats without turning them into victories or abandoned outcomes', () => {
    const fighter = { ...hero(dario, level), currentHp: 1 };
    const active = recover(start([fighter, goblin()], [20, 1]).state);
    const defeat = recover(start([fighter, goblin()], [1, 20, 18, 2]).state);
    expect(active).toMatchObject({ phase: 'AWAITING_ACTION', outcome: null });
    expect(defeat).toMatchObject({ phase: 'FINISHED', outcome: 'DEFEAT' });
    for (const snapshot of [active, defeat]) {
      expect(transitionParty(snapshot).ok).toBe(false);
      for (const outcome of ['VICTORY', 'ABANDONED']) {
        expect(combatSnapshotSchema.safeParse({ ...snapshot, outcome }).success).toBe(false);
      }
    }
  });
});

describe('historical character profile validation', () => {
  const inputs = [hero(dario, 2), hero(lyra, 1), hero(aldren, 2), goblin()];
  const { state, context } = start(inputs, [20, 12, 11, 1, 12, 4]);
  const active = recover(state);
  const victory = recover(use(active, context, 'slash', 'goblin').state);

  it('supports different historical levels within the same party', () => {
    const transition = transitionParty(victory);
    expect(transition).toStrictEqual({ ok: true, players: [inputs[2], inputs[0], inputs[1]] });
  });

  it.each([
    { id: 'lyra', patch: { resources: { spell_slot_1: { current: 1, max: 3 } } } },
    { id: 'aldren', patch: { resources: { spell_slot_1: { current: 1, max: 2 } } } },
    { id: 'aldren', patch: { level: 1 } },
    { id: 'lyra', patch: { level: 2 } },
    { id: 'aldren', patch: { resources: {} } },
    { id: 'lyra', patch: { resources: { spell_slot_1: { current: -1, max: 2 } } } },
    { id: 'aldren', patch: { resources: { spell_slot_1: { current: 4, max: 3 } } } },
    { id: 'aldren', patch: { resources: { spell_slot_1: { current: 1.5, max: 3 } } } },
    {
      id: 'aldren',
      patch: { resources: { ...inputs[2].resources, spell_slot_2: { current: 1, max: 1 } } },
    },
    { id: 'dario', patch: { resources: { spell_slot_1: { current: 0, max: 3 } } } },
    {
      id: 'dario',
      patch: { source: { type: 'CHARACTER', classId: 'unknown', characterId: 'hero' } },
    },
    { id: 'dario', patch: { maxHp: 32_768 } },
    { id: 'dario', patch: { currentHp: 21 } },
    { id: 'aldren', patch: { currentHp: -1 } },
  ])('rejects invalid data %j before rolling and on recovery', ({ id, patch }) => {
    const actors = structuredClone(inputs);
    const invalid = actors.find((actor) => actor.id === id);
    if (!invalid) throw new Error('Missing fixture');
    Object.assign(invalid, patch);
    expect(
      createCombat(deepFreeze(actors), { abilities, dice: new SequenceDiceRoller([]) }),
    ).toMatchObject({
      ok: false,
      error: { code: 'INVALID_COMBAT_STATE' },
    });
    for (const original of [active, victory]) {
      const snapshot = structuredClone(original);
      Object.assign(snapshot.combatants[id], patch);
      expect(combatSnapshotSchema.safeParse(snapshot).success).toBe(false);
      expect(transitionParty(deepFreeze(snapshot)).ok).toBe(false);
    }
  });

  it.each([0, 1.5, 3])('rejects unsupported level %s in snapshots', (level) => {
    const snapshot = structuredClone(victory);
    snapshot.combatants['dario'].level = level;
    expect(combatSnapshotSchema.safeParse(snapshot).success).toBe(false);
    expect(transitionParty(snapshot).ok).toBe(false);
  });
});
