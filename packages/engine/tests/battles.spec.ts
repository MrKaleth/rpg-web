import { describe, expect, it } from 'vitest';
import {
  advanceCombat,
  combatSnapshotSchema,
  createCombat,
  executeAction,
  getAvailableActions,
  type CombatAction,
  type CombatEvent,
  type CombatState,
} from '../src/index.js';
import { abilities, aldren, dario, goblin, lyra, skeleton } from './fixtures/combat.js';
import { unwrap } from './helpers/combat.js';
import { SequenceDiceRoller } from './helpers/sequence-dice-roller.js';

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

const participants = deepFreeze(structuredClone([dario, lyra, aldren, goblin(), skeleton()]));
const definitions = deepFreeze(structuredClone(abilities));
const initiative = [20, 17, 14, 9, 5];

function play(state: CombatState, dice: SequenceDiceRoller, actions: CombatAction[]) {
  const context = { abilities: definitions, dice };
  const events: CombatEvent[] = [];

  for (const action of actions) {
    deepFreeze(state);
    const consumed = dice.consumed;
    expect(getAvailableActions(state, context)).toContainEqual(action);
    expect(dice.consumed).toBe(consumed);

    const resolved = unwrap(executeAction(state, deepFreeze(action), context));
    events.push(...resolved.events);
    state = resolved.state;
    if (state.phase !== 'FINISHED') {
      const next = unwrap(advanceCombat(deepFreeze(state), context));
      events.push(...next.events);
      state = next.state;
    }
  }
  return { state, events };
}

function startBattle(dice: SequenceDiceRoller, actions: CombatAction[]) {
  const context = { abilities: definitions, dice };
  const initial = unwrap(createCombat(participants, context));
  const first = unwrap(advanceCombat(deepFreeze(initial.state), context));
  const result = play(first.state, dice, actions);
  return { state: result.state, events: [...initial.events, ...first.events, ...result.events] };
}

const opening: CombatAction[] = [
  { type: 'USE_ABILITY', actorId: 'dario', abilityId: 'slash', targetIds: ['goblin'] },
  { type: 'USE_ABILITY', actorId: 'lyra', abilityId: 'protect', targetIds: ['aldren'] },
];
const closing: CombatAction[] = [
  { type: 'USE_ABILITY', actorId: 'aldren', abilityId: 'blast', targetIds: [] },
  { type: 'USE_ABILITY', actorId: 'dario', abilityId: 'slash', targetIds: ['skeleton'] },
];
const victoryRolls = [
  ...initiative,
  13,
  4, // Dario derrota al trasgo.
  3,
  3,
  3, // El esqueleto falla la salvación y recibe 6 de daño.
  10, // La protección de Lyra evita que el esqueleto alcance a Aldren.
  13,
  4, // Dario derrota al esqueleto en la segunda ronda.
];

function win() {
  const dice = new SequenceDiceRoller(victoryRolls);
  const result = startBattle(dice, [...opening, ...closing]);
  dice.assertExhausted();
  return result;
}

describe('complete battles through the public API', () => {
  it('replays a victory with identical state and events and leaves frozen inputs intact', () => {
    const { state, events } = win();
    expect(state).toMatchObject({
      round: 2,
      phase: 'FINISHED',
      outcome: 'VICTORY',
      combatants: {
        aldren: { currentHp: 8, resources: { spell_slot_1: { current: 1 } }, effects: [] },
        goblin: { currentHp: 0 },
        skeleton: { currentHp: 0 },
      },
    });
    expect(events).toContainEqual(
      expect.objectContaining({
        type: 'ATTACK_ROLLED',
        actorId: 'skeleton',
        targetId: 'aldren',
        total: 13,
        armorClass: 14,
        hit: false,
      }),
    );
    expect(events.filter((event) => event.type === 'COMBATANT_DEFEATED')).toEqual([
      { type: 'COMBATANT_DEFEATED', targetId: 'goblin' },
      { type: 'COMBATANT_DEFEATED', targetId: 'skeleton' },
    ]);
    expect(events.filter((event) => event.type === 'COMBAT_ENDED')).toHaveLength(1);
    expect(events.at(-1)).toEqual({ type: 'COMBAT_ENDED', outcome: 'VICTORY' });
    expect(win()).toStrictEqual({ state, events });
  });

  it('ends in defeat when the enemies incapacitate the last surviving hero', () => {
    const critical = [20, 6, 6];
    const dice = new SequenceDiceRoller([...initiative, ...critical, ...critical, ...critical]);
    const { state, events } = startBattle(dice, [
      { type: 'END_TURN', actorId: 'dario' },
      { type: 'END_TURN', actorId: 'lyra' },
      { type: 'END_TURN', actorId: 'aldren' },
      { type: 'END_TURN', actorId: 'dario' },
    ]);
    expect(state).toMatchObject({
      round: 2,
      phase: 'FINISHED',
      outcome: 'DEFEAT',
      combatants: {
        dario: { currentHp: 0 },
        lyra: { currentHp: 0 },
        aldren: { currentHp: 0 },
        goblin: { currentHp: 7 },
        skeleton: { currentHp: 13 },
      },
    });
    expect(events.filter((event) => event.type === 'COMBATANT_DEFEATED')).toEqual([
      { type: 'COMBATANT_DEFEATED', targetId: 'aldren' },
      { type: 'COMBATANT_DEFEATED', targetId: 'lyra' },
      { type: 'COMBATANT_DEFEATED', targetId: 'dario' },
    ]);
    expect(events.filter((event) => event.type === 'COMBAT_ENDED')).toHaveLength(1);
    expect(events.at(-1)).toEqual({ type: 'COMBAT_ENDED', outcome: 'DEFEAT' });
    dice.assertExhausted();
  });

  it('resumes a JSON snapshot with an active effect and matches uninterrupted play', () => {
    const dice = new SequenceDiceRoller(victoryRolls);
    const checkpoint = startBattle(dice, opening);
    expect(checkpoint.state.phase).toBe('AWAITING_ACTION');
    expect(checkpoint.state.combatants['aldren'].effects).toHaveLength(1);
    const json: unknown = JSON.parse(JSON.stringify(checkpoint.state));
    const restored = combatSnapshotSchema.safeParse(json);
    if (!restored.success) throw restored.error;
    expect(restored.data).toStrictEqual(checkpoint.state);

    const remaining = new SequenceDiceRoller(victoryRolls.slice(dice.consumed));
    const resumed = play(restored.data, remaining, closing);
    remaining.assertExhausted();
    expect({
      state: resumed.state,
      events: [...checkpoint.events, ...resumed.events],
    }).toStrictEqual(win());
  });
});
