import { describe, expect, it } from 'vitest';
import {
  abilityDefinitionSchema,
  advanceCombat,
  combatActionSchema,
  combatSnapshotSchema,
  createCombat,
  executeAction,
  getAvailableActions,
  type AbilityDefinition,
  type CombatAction,
} from '../src/index.js';
import { abilities, aldren, dario, goblin, lyra, skeleton } from './fixtures/combat.js';
import { start, unwrap, use } from './helpers/combat.js';
import { SequenceDiceRoller } from './helpers/sequence-dice-roller.js';

const heal: CombatAction = {
  type: 'USE_ABILITY',
  actorId: lyra.id,
  abilityId: 'heal',
  targetIds: [dario.id],
};
const pass: CombatAction = { type: 'END_TURN', actorId: lyra.id };

function decision() {
  return start([lyra, dario, { ...aldren, currentHp: 0 }, goblin()], [20, 12, 8, 1]);
}

describe('action validation before spending or rolling', () => {
  it.each([
    { change: { actorId: 'missing' }, code: 'INVALID_ACTOR' },
    { change: { actorId: 'toString' }, code: 'INVALID_ACTOR' },
    { change: { actorId: 'dario' }, code: 'NOT_ACTOR_TURN' },
    { change: { actorId: 'aldren' }, code: 'ACTOR_INCAPACITATED' },
    { change: { abilityId: 'missing' }, code: 'UNKNOWN_ABILITY' },
    { change: { abilityId: 'constructor' }, code: 'UNKNOWN_ABILITY' },
    { change: { abilityId: 'fireBolt' }, code: 'ABILITY_NOT_KNOWN' },
    { change: { targetIds: ['missing'] }, code: 'INVALID_TARGET' },
    { change: { targetIds: ['goblin'] }, code: 'INVALID_TARGET' },
    { change: { abilityId: 'curse', targetIds: ['lyra'] }, code: 'INVALID_TARGET' },
    { change: { targetIds: [] }, code: 'INVALID_TARGET_COUNT' },
    { change: { targetIds: ['dario', 'dario'] }, code: 'INVALID_TARGET_COUNT' },
    { change: { targetIds: ['dario', 'lyra'] }, code: 'INVALID_TARGET_COUNT' },
    { change: { damage: 8 }, code: 'INVALID_ACTION' },
    { change: { rolls: [20] }, code: 'INVALID_ACTION' },
    { change: { resourceCost: null }, code: 'INVALID_ACTION' },
    { change: { currentHp: 12 }, code: 'INVALID_ACTION' },
    { change: { modifier: 20 }, code: 'INVALID_ACTION' },
  ])('rejects $change as $code', ({ change, code }) => {
    const { state, context } = decision();
    const before = structuredClone(state);
    const result = executeAction(state, { ...heal, ...change }, context);
    expect(result).toStrictEqual({ ok: false, error: { code } });
    expect(state).toStrictEqual(before);
    context.dice.assertExhausted();
  });

  it('only accepts the two strict intention shapes', () => {
    expect(combatActionSchema.safeParse({ ...pass, targetIds: [] }).success).toBe(false);
    expect(combatActionSchema.safeParse({ ...heal, targetIds: [null] }).success).toBe(false);
    expect(combatActionSchema.safeParse({ type: 'SKIP', actorId: lyra.id }).success).toBe(false);
  });

  it('closes the turn voluntarily without spending resources or emitting a premature turn event', () => {
    const { state, context } = decision();
    const result = unwrap(executeAction(state, pass, context));
    expect(result.events).toEqual([]);
    expect(result.state.phase).toBe('TURN_END');
    expect(result.state.combatants['lyra']).toEqual({
      ...state.combatants['lyra'],
      actionEconomy: { actions: 0 },
    });
    expect(executeAction(result.state, heal, context)).toEqual({
      ok: false,
      error: { code: 'INVALID_COMBAT_PHASE' },
    });
    context.dice.assertExhausted();
  });

  it('rejects attempts to play an enemy action even during automatic resolution', () => {
    const context = { abilities, dice: new SequenceDiceRoller([1, 20]) };
    const { state } = unwrap(createCombat([lyra, goblin()], context));
    const action = { ...heal, actorId: 'goblin', abilityId: 'bite', targetIds: ['lyra'] };
    state.combatants['goblin'].actionEconomy.actions = 1;
    state.phase = 'RESOLVING_ACTION';
    expect(getAvailableActions(state, context)).toEqual([]);
    expect(executeAction(state, action, context)).toEqual({
      ok: false,
      error: { code: 'INVALID_COMBAT_PHASE' },
    });
    context.dice.assertExhausted();
  });

  it('requires an available action before using an ability', () => {
    const { state, context } = decision();
    state.combatants['lyra'].actionEconomy.actions = 0;
    expect(executeAction(state, pass, context)).toEqual({
      ok: false,
      error: { code: 'INSUFFICIENT_ACTIONS' },
    });
    expect(getAvailableActions(state, context)).toEqual([]);
    expect(executeAction(state, heal, context)).toEqual({
      ok: false,
      error: { code: 'INSUFFICIENT_ACTIONS' },
    });
    context.dice.assertExhausted();
  });

  it.each([
    ['lyra', 2],
    ['dario', 1],
  ] as const)('rejects excess actions on %s', (id, actions) => {
    const { state, context } = decision();
    state.combatants[id].actionEconomy.actions = actions;
    const failure = { ok: false, error: { code: 'INVALID_COMBAT_STATE' } };
    expect(executeAction(state, heal, context)).toEqual(failure);
    expect(advanceCombat(state, context)).toEqual(failure);
    expect(getAvailableActions(state, context)).toEqual([]);
    context.dice.assertExhausted();
  });

  it('rejects corrupt state at each entry point', () => {
    const { state, context } = decision();
    state.turnIndex = -1;
    const failure = { ok: false, error: { code: 'INVALID_COMBAT_STATE' } };
    expect(getAvailableActions(state, context)).toEqual([]);
    expect(executeAction(state, pass, context)).toEqual(failure);
    expect(advanceCombat(state, context)).toEqual(failure);
    context.dice.assertExhausted();
  });
});

describe('legal menu and resource costs', () => {
  it('offers exactly one intention per valid selection including the actor and excluding downed allies', () => {
    const { state, context } = decision();
    expect(getAvailableActions(state, context)).toEqual([
      { ...heal, targetIds: ['lyra'] },
      heal,
      { ...heal, abilityId: 'protect', targetIds: ['lyra'] },
      { ...heal, abilityId: 'protect' },
      { ...heal, abilityId: 'curse', targetIds: ['goblin'] },
      pass,
    ]);
    context.dice.assertExhausted();
  });

  it.each(['SELF', 'ALL_ALLIES', 'ALL_ENEMIES'] as const)(
    'expands %s only in the engine',
    (targeting) => {
      const caster = { ...lyra, abilities: ['protect'] };
      const { state, context } = start(
        [caster, goblin(), dario, { ...aldren, currentHp: 0 }, skeleton()],
        [20, 1, 13, 10, 5],
        { ...abilities, protect: { ...abilities.protect, targeting } },
      );
      const action = { ...heal, abilityId: 'protect', targetIds: [] };
      expect(getAvailableActions(state, context)).toEqual([action, pass]);
      expect(executeAction(state, { ...action, targetIds: ['lyra'] }, context)).toEqual({
        ok: false,
        error: { code: 'INVALID_TARGET_COUNT' },
      });
      const result = unwrap(executeAction(state, action, context));
      const targets = {
        SELF: ['lyra'],
        ALL_ALLIES: ['lyra', 'dario'],
        ALL_ENEMIES: ['skeleton', 'goblin'],
      }[targeting];
      expect(result.events[0]).toMatchObject({ type: 'ABILITY_USED', targetIds: targets });
      expect(
        result.events
          .filter((event) => event.type === 'EFFECT_APPLIED')
          .map((event) => event.targetId),
      ).toEqual(targets);
      context.dice.assertExhausted();
    },
  );

  it.each([undefined, 0, 1])('hides and rejects an unaffordable cost with %s slots', (current) => {
    const { state, context } = decision();
    const actor = state.combatants['lyra'];
    actor.resources = current === undefined ? {} : { spell_slot_1: { current, max: 2 } };
    const catalog = {
      ...abilities,
      heal: { ...abilities.heal, resourceCost: { resourceId: 'spell_slot_1', amount: 2 } },
    };
    const expensive = { ...context, abilities: catalog };
    const menu = getAvailableActions(state, expensive);
    expect(menu).not.toContainEqual(heal);
    expect(menu).toContainEqual({ ...heal, abilityId: 'protect' });
    expect(executeAction(state, heal, expensive)).toEqual({
      ok: false,
      error: { code: 'INSUFFICIENT_RESOURCES' },
    });
    expect(actor.actionEconomy.actions).toBe(1);
    expect(actor.resources['spell_slot_1']?.current).toBe(current);
    context.dice.assertExhausted();
  });

  it('spends both action and cost exactly once on a miss', () => {
    const charged = {
      ...abilities.fireBolt,
      resourceCost: { resourceId: 'spell_slot_1', amount: 2 },
    };
    const { state, context } = start([aldren, goblin()], [20, 1, 1], {
      ...abilities,
      fireBolt: charged,
    });
    const result = use(state, context, 'fireBolt', 'goblin');
    expect(result.events).toMatchObject([
      { type: 'ABILITY_USED' },
      { type: 'RESOURCE_SPENT', amount: 2, remaining: 0 },
      { type: 'ATTACK_ROLLED', hit: false },
    ]);
    expect(result.state.combatants['aldren']).toMatchObject({
      actionEconomy: { actions: 0 },
      resources: { spell_slot_1: { current: 0 } },
    });
    expect(state.combatants['aldren'].resources['spell_slot_1'].current).toBe(2);
    context.dice.assertExhausted();
  });
});

describe('content and transaction boundaries', () => {
  it('checks restored modifiers against the referenced ability and duration', () => {
    const { state, context } = decision();
    const protectedTurn = use(state, context, 'protect', 'dario');
    const next = unwrap(advanceCombat(protectedTurn.state, context)).state;
    const snapshot = combatSnapshotSchema.parse(next);
    const incompatible = { ...abilities, protect: { ...abilities.heal, id: 'protect' } };
    const failure = { ok: false, error: { code: 'INVALID_COMBAT_STATE' } };
    expect(advanceCombat(snapshot, { ...context, abilities: incompatible })).toEqual(failure);
    snapshot.combatants['dario'].effects[0].remainingTurns++;
    expect(advanceCombat(snapshot, context)).toEqual(failure);
    context.dice.assertExhausted();
  });

  it('validates external ability references again after restoring a snapshot', () => {
    const { state, context } = decision();
    const restored = combatSnapshotSchema.parse(JSON.parse(JSON.stringify(state)));
    const empty = { ...context, abilities: {} };
    expect(getAvailableActions(restored, empty)).toEqual([]);
    expect(advanceCombat(restored, empty)).toEqual({
      ok: false,
      error: { code: 'UNKNOWN_ABILITY' },
    });
    expect(executeAction(restored, heal, empty)).toEqual({
      ok: false,
      error: { code: 'UNKNOWN_ABILITY' },
    });
    context.dice.assertExhausted();
  });

  it('rejects mismatched catalog keys before initiative', () => {
    const context = {
      abilities: { ...abilities, bite: abilities.slash },
      dice: new SequenceDiceRoller([]),
    };
    expect(createCombat([lyra, goblin()], context)).toEqual({
      ok: false,
      error: { code: 'INVALID_ABILITY' },
    });
  });

  it.each([
    { effects: [] },
    { actionCost: 'REACTION' },
    { effects: [{ ...abilities.protect.effects[0], durationTurns: 0 }] },
    { effects: [{ ...abilities.slash.effects[0], dice: { count: 1000, sides: 6 } }] },
    { effects: [{ ...abilities.slash.effects[0], onSave: 'HALF' }] },
    { resolution: abilities.blast.resolution },
    { resourceCost: { resourceId: 'spell_slot_1', amount: 0 } },
  ])('rejects incompatible content %j', (patch) => {
    expect(abilityDefinitionSchema.safeParse({ ...abilities.slash, ...patch }).success).toBe(false);
  });

  it('discards partial effects and events if a later roll is out of range', () => {
    const doubleHeal: AbilityDefinition = {
      ...abilities.heal,
      effects: [...abilities.heal.effects, ...abilities.heal.effects],
    };
    const { state, context } = start([lyra, { ...dario, currentHp: 1 }, goblin()], [20, 10, 1], {
      ...abilities,
      heal: doubleHeal,
    });
    const before = structuredClone(state);
    let consumed = 0;
    const dice = { roll: () => (++consumed === 1 ? 2 : 9) };
    expect(executeAction(state, heal, { ...context, dice })).toStrictEqual({
      ok: false,
      error: { code: 'INVALID_DICE_RESULT' },
    });
    expect(consumed).toBe(2);
    expect(state).toStrictEqual(before);
  });

  it('propagates unexpected adapter errors without modifying the original state', () => {
    const { state, context } = decision();
    const before = structuredClone(state);
    expect(() => executeAction(state, heal, context)).toThrow('Exhausted dice sequence');
    expect(state).toStrictEqual(before);
  });
});
