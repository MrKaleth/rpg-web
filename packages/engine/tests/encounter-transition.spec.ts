import { describe, expect, it } from 'vitest';
import {
  advanceCombat,
  combatSnapshotSchema,
  createCombat,
  effectiveArmorClass,
  getAvailableActions,
  transitionParty,
  type CombatSnapshot,
  type CombatantInput,
} from '../src/index.js';
import { abilities, aldren, dario, goblin, lyra, skeleton } from './fixtures/combat.js';
import { deepFreeze, start, unwrap, use } from './helpers/combat.js';
import { SequenceDiceRoller } from './helpers/sequence-dice-roller.js';

const party = deepFreeze(
  structuredClone([dario, lyra, aldren]).map((actor, index) => ({
    ...actor,
    id: `p${index + 1}`,
  })),
);

function victory(lyraHp = 6, aldrenHp = 7) {
  const { state, context } = start(
    [
      { ...party[0], currentHp: 5 },
      { ...party[1], currentHp: lyraHp, resources: { spell_slot_1: { current: 1, max: 2 } } },
      { ...party[2], currentHp: aldrenHp, resources: { spell_slot_1: { current: 0, max: 2 } } },
      goblin('e1'),
    ],
    [17, 9, 10, 3, 13, 4],
  );
  const won = use(state, context, 'slash', 'e1');
  context.dice.assertExhausted();
  return combatSnapshotSchema.parse(won.state);
}

function survivors(snapshot: CombatSnapshot): CombatantInput[] {
  const result = transitionParty(deepFreeze(snapshot));
  if (!result.ok) throw new Error(result.error.code);
  return result.players;
}

describe('transitionParty', () => {
  it('carries base stats and exact HP and resources by character, independent of initiative', () => {
    const snapshot = victory();
    expect(snapshot.initiativeOrder).toEqual(['p1', 'p3', 'p2', 'e1']);
    expect(survivors(snapshot)).toStrictEqual([
      { ...party[0], currentHp: 5 },
      { ...party[1], currentHp: 6, resources: { spell_slot_1: { current: 1, max: 2 } } },
      { ...party[2], currentHp: 7, resources: { spell_slot_1: { current: 0, max: 2 } } },
    ]);
  });

  it.each([
    { lyraHp: 0, aldrenHp: 7, nextHp: [5, 1, 7] },
    { lyraHp: 0, aldrenHp: 0, nextHp: [5, 1, 1] },
  ])('restores only fallen characters to one HP ($nextHp)', ({ lyraHp, aldrenHp, nextHp }) => {
    const snapshot = victory(lyraHp, aldrenHp);
    const players = survivors(snapshot);
    expect(players.map((actor) => actor.currentHp)).toEqual(nextHp);
    expect(players[1].resources).toEqual({ spell_slot_1: { current: 1, max: 2 } });
    expect(players[2].resources).toEqual({ spell_slot_1: { current: 0, max: 2 } });
    expect(snapshot.combatants['p2'].currentHp).toBe(lyraHp);
    expect(snapshot.combatants['p3'].currentHp).toBe(aldrenHp);
  });

  it('returns deterministic, independent copies of all nested data', () => {
    const snapshot = victory();
    const original = structuredClone(snapshot);
    const first = survivors(snapshot);
    const second = survivors(snapshot);
    expect(second).toStrictEqual(first);
    for (const player of first) {
      const previous = snapshot.combatants[player.id];
      expect(player.source).not.toBe(previous.source);
      expect(player.attributes).not.toBe(previous.attributes);
      expect(player.abilities).not.toBe(previous.abilities);
      expect(player.savingThrowProficiencies).not.toBe(previous.savingThrowProficiencies);
      expect(player.resources).not.toBe(previous.resources);
    }
    first[1].resources['spell_slot_1'].current = 0;
    expect(second[1].resources['spell_slot_1'].current).toBe(1);
    expect(snapshot).toStrictEqual(original);
  });

  it('drops protection and starts a fresh turn with base armor and new initiative', () => {
    const { state, context } = start([lyra, dario, goblin()], [20, 15, 4, 13, 4]);
    const protection = use(state, context, 'protect', 'dario');
    const turn = unwrap(advanceCombat(protection.state, context));
    expect(effectiveArmorClass(turn.state.combatants['dario'])).toBe(18);
    const won = combatSnapshotSchema.parse(use(turn.state, context, 'slash', 'goblin').state);
    context.dice.assertExhausted();
    expect(won.turnIndex).toBe(1);
    const players = survivors(won);
    expect(players).toStrictEqual([dario, lyra]);

    const dice = new SequenceDiceRoller([18, 8, 2]);
    const initial = unwrap(createCombat([...players, skeleton()], { abilities, dice }));
    expect(initial.state).toMatchObject({
      round: 1,
      turnIndex: 0,
      phase: 'TURN_START',
      outcome: null,
      initiativeOrder: ['dario', 'lyra', 'skeleton'],
    });
    expect(initial.events.map((event) => event.type)).toEqual([
      'INITIATIVE_ROLLED',
      'INITIATIVE_ROLLED',
      'INITIATIVE_ROLLED',
      'ROUND_STARTED',
    ]);
    for (const actor of Object.values(initial.state.combatants)) {
      expect(actor.actionEconomy.actions).toBe(0);
      expect(actor.effects).toEqual([]);
    }
    const next = unwrap(advanceCombat(initial.state, { abilities, dice }));
    expect(next.state.combatants['dario'].actionEconomy.actions).toBe(1);
    expect(effectiveArmorClass(next.state.combatants['dario'])).toBe(16);
    dice.assertExhausted();
  });

  it('starts the next encounter with exhausted slots, fresh enemies and the correct choices', () => {
    const players = survivors(victory(0, 0));
    const { state, context } = start([...players, skeleton('e1'), goblin('e2')], [12, 4, 19, 3, 2]);
    expect(state.combatants['p3']).toMatchObject({
      ...party[2],
      currentHp: 1,
      resources: { spell_slot_1: { current: 0, max: 2 } },
    });
    expect(state.combatants['e1']).toMatchObject(skeleton('e1'));
    expect(state.combatants['e2']).toMatchObject(goblin('e2'));
    expect(getAvailableActions(state, context)).toEqual([
      { type: 'USE_ABILITY', actorId: 'p3', abilityId: 'fireBolt', targetIds: ['e1'] },
      { type: 'USE_ABILITY', actorId: 'p3', abilityId: 'fireBolt', targetIds: ['e2'] },
      { type: 'END_TURN', actorId: 'p3' },
    ]);
    context.dice.assertExhausted();
  });

  it('distinguishes entry HP from new automatic damage before the first decision', () => {
    const players = survivors(victory(6, 0));
    const context = { abilities, dice: new SequenceDiceRoller([17, 6, 9, 20, 17, 3]) };
    const initial = unwrap(createCombat([...players, skeleton('e1')], context));
    const next = unwrap(advanceCombat(initial.state, context));
    expect(initial.state.combatants['p3'].currentHp).toBe(1);
    expect(next.events).toContainEqual(
      expect.objectContaining({
        type: 'DAMAGE_DEALT',
        actorId: 'e1',
        targetId: 'p3',
        amount: 1,
        remainingHp: 0,
      }),
    );
    expect(combatSnapshotSchema.parse(next.state).combatants['p3'].currentHp).toBe(0);
    expect(players[2].currentHp).toBe(1);
    context.dice.assertExhausted();
  });

  it('keeps new attempts and the original two-goblin training at full capacity', () => {
    survivors(victory(0, 0));
    const { state, context } = start([...party, goblin('e1'), goblin('e2')], [18, 15, 14, 2, 1]);
    for (const actor of Object.values(state.combatants)) {
      expect(actor.currentHp).toBe(actor.maxHp);
      for (const resource of Object.values(actor.resources))
        expect(resource.current).toBe(resource.max);
    }
    context.dice.assertExhausted();
  });

  it('rejects a playable decision and a defeat even if each is a valid snapshot', () => {
    const active = start([dario, goblin()], [18, 1]);
    const lost = start([{ ...dario, currentHp: 1 }, goblin()], [2, 17, 18, 3]);
    for (const { state } of [active, lost]) {
      expect(transitionParty(combatSnapshotSchema.parse(state))).toEqual({
        ok: false,
        error: { code: 'INVALID_COMBAT_STATE' },
      });
    }
  });

  it.each([
    { currentHp: -1 },
    { currentHp: lyra.maxHp + 1 },
    { source: { ...dario.source } },
    { actionEconomy: { actions: 1 } },
    { resources: { spell_slot_1: { current: 3, max: 2 } } },
    { resources: { spell_slot_1: { current: -1, max: 2 } } },
  ])('rejects inconsistent victory data %j without repairing it', (patch) => {
    const snapshot = victory();
    Object.assign(snapshot.combatants['p2'], patch);
    expect(transitionParty(deepFreeze(snapshot))).toEqual({
      ok: false,
      error: { code: 'INVALID_COMBAT_STATE' },
    });
  });
});
