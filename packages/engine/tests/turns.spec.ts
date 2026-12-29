import { expect, it } from 'vitest';
import { advanceCombat, createCombat, executeAction, getAvailableActions } from '../src/index.js';
import { abilities, aldren, dario, goblin, lyra, skeleton } from './fixtures/combat.js';
import { start, unwrap, use } from './helpers/combat.js';
import { SequenceDiceRoller } from './helpers/sequence-dice-roller.js';

it('skips incapacitated actors, runs consecutive enemy turns and restores one action next round', () => {
  const participants = [dario, { ...lyra, currentHp: 0 }, goblin(), skeleton()];
  const { state, context } = start(participants, [20, 15, 10, 5, 1, 1, 1]);
  expect(state.combatants['dario'].actionEconomy.actions).toBe(1);
  const ended = use(state, context, 'slash', 'goblin');
  expect(ended.state.phase).toBe('TURN_END');
  expect(ended.state.combatants['dario'].actionEconomy.actions).toBe(0);
  expect(getAvailableActions(ended.state, context)).toEqual([]);

  const next = unwrap(advanceCombat(ended.state, context));
  expect(next.events).toMatchObject([
    { type: 'TURN_ENDED', actorId: 'dario' },
    { type: 'TURN_STARTED', actorId: 'goblin' },
    { type: 'ABILITY_USED', actorId: 'goblin', abilityId: 'bite' },
    { type: 'ATTACK_ROLLED', actorId: 'goblin' },
    { type: 'TURN_ENDED', actorId: 'goblin' },
    { type: 'TURN_STARTED', actorId: 'skeleton' },
    { type: 'ABILITY_USED', actorId: 'skeleton', abilityId: 'bite' },
    { type: 'ATTACK_ROLLED', actorId: 'skeleton' },
    { type: 'TURN_ENDED', actorId: 'skeleton' },
    { type: 'ROUND_STARTED', round: 2 },
    { type: 'TURN_STARTED', actorId: 'dario', round: 2 },
  ]);
  expect(next.state).toMatchObject({
    round: 2,
    turnIndex: 0,
    phase: 'AWAITING_ACTION',
    initiativeOrder: ['dario', 'lyra', 'goblin', 'skeleton'],
    combatants: {
      dario: { actionEconomy: { actions: 1 } },
      lyra: { currentHp: 0, actionEconomy: { actions: 0 } },
    },
  });
  context.dice.assertExhausted();
});

it('stops at the next player and never repeats a stable turn', () => {
  const { state, context } = start([dario, lyra, goblin()], [20, 10, 1]);
  const ended = unwrap(executeAction(state, { type: 'END_TURN', actorId: dario.id }, context));
  const next = unwrap(advanceCombat(ended.state, context));
  expect(next.state).toMatchObject({ phase: 'AWAITING_ACTION', turnIndex: 1, round: 1 });
  expect(next.state.combatants['lyra'].actionEconomy.actions).toBe(1);
  const before = structuredClone(next.state);
  expect(unwrap(advanceCombat(next.state, context))).toEqual({
    ok: true,
    state: before,
    events: [],
  });
  expect(next.state).toEqual(before);
  context.dice.assertExhausted();
});

it.each([
  { reason: 'fewest positive HP', hp: [0, 6, 5], target: 'aldren' },
  { reason: 'higher initiative on equal HP', hp: [4, 4, 8], target: 'lyra' },
])('uses the first affordable attack against the player with $reason', ({ hp, target }) => {
  const enemy = {
    ...goblin(),
    abilities: ['protect', 'blast', 'slash', 'bite'],
    resources: { spell_slot_1: { current: 0, max: 1 } },
  };
  const players = [dario, lyra, aldren].map((player, index) => ({
    ...player,
    currentHp: hp[index],
  }));
  const dice = new SequenceDiceRoller([5, 10, 15, 20, 1]);
  const context = { abilities, dice };
  const initial = unwrap(createCombat([...players, enemy], context));
  expect(getAvailableActions(initial.state, context)).toEqual([]);
  const { state, events } = unwrap(advanceCombat(initial.state, context));

  expect(events).toMatchObject([
    { type: 'TURN_STARTED', actorId: 'goblin' },
    { type: 'ABILITY_USED', actorId: 'goblin', abilityId: 'slash', targetIds: [target] },
    { type: 'ATTACK_ROLLED', actorId: 'goblin' },
    { type: 'TURN_ENDED', actorId: 'goblin' },
    { type: 'TURN_STARTED', actorId: 'aldren' },
  ]);
  expect(state.phase).toBe('AWAITING_ACTION');
  expect(state.combatants['goblin'].actionEconomy.actions).toBe(0);
  dice.assertExhausted();
});

it('ends an enemy turn without rolling when only support abilities are legal', () => {
  const enemy = {
    ...goblin(),
    abilities: ['protect', 'blast'],
    resources: { spell_slot_1: { current: 0, max: 1 } },
  };
  const dice = new SequenceDiceRoller([1, 20]);
  const context = { abilities, dice };
  const initial = unwrap(createCombat([dario, enemy], context));
  expect(unwrap(advanceCombat(initial.state, context)).events).toMatchObject([
    { type: 'TURN_STARTED', actorId: 'goblin' },
    { type: 'TURN_ENDED', actorId: 'goblin' },
    { type: 'TURN_STARTED', actorId: 'dario' },
  ]);
  dice.assertExhausted();
});

it('stops on the killing blow, rejects further actions and never repeats COMBAT_ENDED', () => {
  const context = { abilities, dice: new SequenceDiceRoller([20, 1, 20, 1, 1]) };
  const initial = unwrap(createCombat([goblin(), { ...dario, currentHp: 3 }], context));
  const { state, events } = unwrap(advanceCombat(initial.state, context));
  expect(state).toMatchObject({ phase: 'FINISHED', outcome: 'DEFEAT', round: 1 });
  expect(events.map((event) => event.type)).toEqual([
    'TURN_STARTED',
    'ABILITY_USED',
    'ATTACK_ROLLED',
    'DAMAGE_DEALT',
    'COMBATANT_DEFEATED',
    'COMBAT_ENDED',
  ]);
  expect(getAvailableActions(state, context)).toEqual([]);
  expect(executeAction(state, { type: 'END_TURN', actorId: dario.id }, context)).toMatchObject({
    ok: false,
    error: { code: 'COMBAT_ALREADY_FINISHED' },
  });
  expect(unwrap(advanceCombat(state, context))).toEqual({ ok: true, state, events: [] });
  context.dice.assertExhausted();
});

// 33 turnos enemigos de tres pasos, un posible turno omitido y el inicio de turno del jugador.
function automaticTurns(skipAlly: boolean) {
  const enemies = Array.from({ length: 33 }, (_, index) => ({
    ...goblin(`goblin-${index}`),
    abilities: ['protect'],
  }));
  const participants = [...enemies, ...(skipAlly ? [{ ...lyra, currentHp: 0 }] : []), dario];
  const rolls = [...enemies.map(() => 20), ...(skipAlly ? [10] : []), 1];
  const context = { abilities, dice: new SequenceDiceRoller(rolls) };
  const { state } = unwrap(createCombat(participants, context));
  return { state, context };
}

it('accepts a player decision reached on the 100th automatic step', () => {
  const { state, context } = automaticTurns(false);
  const next = unwrap(advanceCombat(state, context));
  expect(next.state).toMatchObject({ phase: 'AWAITING_ACTION', turnIndex: 33 });
  expect(next.events.at(-1)).toMatchObject({ type: 'TURN_STARTED', actorId: 'dario' });
});

it('rejects a 101st automatic step without publishing or mutating a partial state', () => {
  const { state, context } = automaticTurns(true);
  const original = structuredClone(state);
  const result = advanceCombat(state, context);
  expect(result).toMatchObject({ ok: false, error: { code: 'MAX_ADVANCE_STEPS_EXCEEDED' } });
  expect(result).not.toHaveProperty('state');
  expect(result).not.toHaveProperty('events');
  expect(state).toEqual(original);
});
