import { expect, it } from 'vitest';
import { createCombat } from '../src/index.js';
import { abilities, dario, goblin, lyra } from './fixtures/combat.js';
import { unwrap } from './helpers/combat.js';
import { SequenceDiceRoller } from './helpers/sequence-dice-roller.js';

it('rolls initiative once per participant and starts round one in descending order', () => {
  const dice = new SequenceDiceRoller([9, 17, 12].map((value) => ({ sides: 20, value })));
  const { state, events } = unwrap(createCombat([dario, goblin(), lyra], { abilities, dice }));

  expect(events).toMatchObject([
    { type: 'INITIATIVE_ROLLED', actorId: 'dario', roll: 9, modifier: 1, total: 10 },
    { type: 'INITIATIVE_ROLLED', actorId: 'goblin', roll: 17, modifier: 2, total: 19 },
    { type: 'INITIATIVE_ROLLED', actorId: 'lyra', roll: 12, modifier: 1, total: 13 },
    { type: 'ROUND_STARTED', round: 1 },
  ]);
  expect(state).toMatchObject({
    schemaVersion: 1,
    round: 1,
    phase: 'TURN_START',
    turnIndex: 0,
    initiativeOrder: ['goblin', 'lyra', 'dario'],
    outcome: null,
    combatants: {
      dario: {
        ...dario,
        initiative: 10,
        proficiencyBonus: 2,
        effects: [],
        actionEconomy: { actions: 0 },
      },
      goblin: { initiative: 19 },
      lyra: { initiative: 13 },
    },
  });
  dice.assertExhausted();
});

it('breaks ties by Dexterity score even with equal modifiers, then by instance ID', () => {
  const enemy = goblin('goblin-z');
  enemy.attributes.dexterity = 13;
  const dice = new SequenceDiceRoller([10, 10, 10]);
  const { state } = unwrap(
    createCombat([dario, enemy, { ...enemy, id: 'goblin-a' }], { abilities, dice }),
  );

  expect(state.initiativeOrder).toEqual(['goblin-a', 'goblin-z', 'dario']);
  const first = state.combatants['goblin-a'];
  const second = state.combatants['goblin-z'];
  expect(first.source).toEqual(second.source);
  expect(first.attributes).not.toBe(second.attributes);
  expect(first.actionEconomy).not.toBe(second.actionEconomy);
  enemy.attributes.dexterity = 5;
  expect(first.attributes.dexterity).toBe(13);
  expect(second.attributes.dexterity).toBe(13);
  dice.assertExhausted();
});

it.each([
  { reason: 'duplicate IDs', participants: [dario, goblin(dario.id)] },
  { reason: 'missing players', participants: [goblin()] },
  { reason: 'missing enemies', participants: [dario] },
  { reason: 'no conscious player', participants: [{ ...dario, currentHp: 0 }, goblin()] },
  { reason: 'no conscious enemy', participants: [dario, { ...goblin(), currentHp: 0 }] },
  { reason: 'level above 20', participants: [{ ...dario, level: 21 }, goblin()] },
  { reason: 'negative HP', participants: [{ ...dario, currentHp: -1 }, goblin()] },
  {
    reason: 'HP above maximum',
    participants: [{ ...dario, currentHp: dario.maxHp + 1 }, goblin()],
  },
  {
    reason: 'invalid attribute',
    participants: [{ ...dario, attributes: { ...dario.attributes, dexterity: 0 } }, goblin()],
  },
  {
    reason: 'resource above capacity',
    participants: [{ ...lyra, resources: { spell_slot_1: { current: 3, max: 2 } } }, goblin()],
  },
])('rejects $reason before rolling initiative', ({ participants }) => {
  const dice = new SequenceDiceRoller([]);
  expect(createCombat(participants, { abilities, dice })).toMatchObject({
    ok: false,
    error: { code: 'INVALID_COMBAT_STATE' },
  });
  expect(dice.consumed).toBe(0);
});

it('rejects an unknown ability on the last participant before rolling any dice', () => {
  const dice = new SequenceDiceRoller([]);
  const participants = [dario, { ...goblin(), abilities: ['bite', 'missing'] }];
  expect(createCombat(participants, { abilities, dice })).toMatchObject({
    ok: false,
    error: { code: 'UNKNOWN_ABILITY' },
  });
  expect(dice.consumed).toBe(0);
});
