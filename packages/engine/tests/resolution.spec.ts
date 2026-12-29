import { describe, expect, it } from 'vitest';
import { executeAction } from '../src/index.js';
import { abilities, aldren, dario, goblin, lyra, skeleton } from './fixtures/combat.js';
import { start, use } from './helpers/combat.js';

describe('attack rolls and damage', () => {
  it.each([
    { roll: 12, armorClass: 13, damage: [2], hp: 8, hit: true, critical: false },
    { roll: 7, armorClass: 13, damage: [], hp: 13, hit: false, critical: false },
    { roll: 8, armorClass: 13, damage: [2], hp: 8, hit: true, critical: false },
    { roll: 1, armorClass: 6, damage: [], hp: 13, hit: false, critical: false },
    { roll: 20, armorClass: 26, damage: [2, 3], hp: 5, hit: true, critical: true },
  ])(
    'resolves a natural $roll against AC $armorClass',
    ({ roll, armorClass, damage, hp, hit, critical }) => {
      const { state, context } = start(
        [dario, { ...skeleton(), armorClass }],
        [20, 1, roll, ...damage],
      );
      const result = use(state, context, 'slash', 'skeleton');

      expect(result.events.filter((event) => event.type === 'ATTACK_ROLLED')).toMatchObject([
        { roll, modifier: 5, total: roll + 5, armorClass, hit, critical },
      ]);
      const dealt = result.events.filter((event) => event.type === 'DAMAGE_DEALT');
      expect(dealt).toMatchObject(hit ? [{ rolls: damage, modifier: 3, remainingHp: hp }] : []);
      expect(result.state.combatants['skeleton'].currentHp).toBe(hp);
      context.dice.assertExhausted();
    },
  );

  it.each([4, 8])('reports exactly one defeat when 1d8 + 3 rolls %i against 7 HP', (roll) => {
    const { state, context } = start([dario, goblin()], [20, 1, 8, roll]);
    const result = use(state, context, 'slash', 'goblin');

    expect(result.state.combatants['goblin'].currentHp).toBe(0);
    expect(result.events.filter((event) => event.type === 'DAMAGE_DEALT')).toMatchObject([
      { amount: 7, remainingHp: 0 },
    ]);
    expect(result.events.filter((event) => event.type === 'COMBATANT_DEFEATED')).toHaveLength(1);
    expect(result.events.at(-1)?.type).toBe('COMBAT_ENDED');
    context.dice.assertExhausted();
  });

  it('does not heal a wounded target when damage has a negative total', () => {
    const weak = { ...dario, attributes: { ...dario.attributes, strength: 4 } };
    const { state, context } = start([weak, { ...goblin(), currentHp: 4 }], [20, 1, 15, 1]);
    expect(use(state, context, 'slash', 'goblin').state.combatants['goblin'].currentHp).toBe(4);
    context.dice.assertExhausted();
  });
});

describe('healing', () => {
  it.each([
    { currentHp: 2, amount: 7, remainingHp: 9 },
    { currentHp: 10, amount: 2, remainingHp: 12 },
  ])(
    'reports only the HP recovered starting at $currentHp HP',
    ({ currentHp, amount, remainingHp }) => {
      const { state, context } = start([lyra, { ...dario, currentHp }, goblin()], [20, 10, 1, 4]);
      const result = use(state, context, 'heal', 'dario');

      expect(result.state.combatants['dario']).toMatchObject({
        currentHp: remainingHp,
        effects: [],
      });
      expect(result.events.filter((event) => event.type === 'HEALING_APPLIED')).toMatchObject([
        { rolls: [4], modifier: 3, amount, remainingHp },
      ]);
      context.dice.assertExhausted();
    },
  );

  it('never converts a negative healing total into damage', () => {
    const caster = { ...lyra, currentHp: 4, attributes: { ...lyra.attributes, wisdom: 4 } };
    const { state, context } = start([caster, goblin()], [20, 1, 1]);
    expect(use(state, context, 'heal', 'lyra').state.combatants['lyra'].currentHp).toBe(4);
    context.dice.assertExhausted();
  });

  it('rejects healing an incapacitated ally without rolling or spending a spell slot', () => {
    const { state, context } = start(
      [lyra, { ...dario, currentHp: 1 }, goblin()],
      [15, 1, 20, 15, 1],
    );
    expect(state.combatants['dario'].currentHp).toBe(0);
    const result = executeAction(
      state,
      { type: 'USE_ABILITY', actorId: 'lyra', abilityId: 'heal', targetIds: ['dario'] },
      context,
    );
    expect(result).toMatchObject({ ok: false, error: { code: 'INVALID_TARGET' } });
    expect(state.combatants['lyra'].resources['spell_slot_1'].current).toBe(2);
    context.dice.assertExhausted();
  });
});

describe('saving throws and area damage', () => {
  it('resolves saves in initiative order, shares one damage roll and spends one slot', () => {
    const { state, context } = start([aldren, skeleton(), goblin()], [20, 1, 10, 10, 11, 4, 5]);
    const result = use(state, context, 'blast');

    expect(result.events.filter((event) => event.type === 'SAVING_THROW_ROLLED')).toMatchObject([
      { targetId: 'goblin', roll: 10, total: 12, dc: 13, success: false },
      { targetId: 'skeleton', roll: 11, total: 13, dc: 13, success: true },
    ]);
    expect(result.events.filter((event) => event.type === 'DAMAGE_DEALT')).toMatchObject([
      { targetId: 'goblin', rolls: [4, 5], halved: false, amount: 7, remainingHp: 0 },
      { targetId: 'skeleton', rolls: [4, 5], halved: true, amount: 4, remainingHp: 9 },
    ]);
    expect(result.events.filter((event) => event.type === 'RESOURCE_SPENT')).toMatchObject([
      { amount: 1, remaining: 1 },
    ]);
    expect(result.state.combatants['aldren'].resources['spell_slot_1'].current).toBe(1);
    expect(result.state.combatants['skeleton'].currentHp).toBe(9);
    expect(result.state.outcome).toBeNull();
    context.dice.assertExhausted();
  });

  it('reports both area defeats before declaring victory', () => {
    const { state, context } = start([aldren, goblin('a'), goblin('b')], [20, 1, 10, 4, 3, 5, 5]);
    const result = use(state, context, 'blast');
    expect(result.events.filter((event) => event.type === 'COMBATANT_DEFEATED')).toMatchObject([
      { targetId: 'b' },
      { targetId: 'a' },
    ]);
    expect(result.events.at(-1)).toMatchObject({ type: 'COMBAT_ENDED', outcome: 'VICTORY' });
    context.dice.assertExhausted();
  });

  it('allows a natural 1 to save and prevent all damage with NONE', () => {
    const caster = { ...aldren, attributes: { ...aldren.attributes, intelligence: 2 } };
    const enemy = goblin();
    const target = { ...enemy, attributes: { ...enemy.attributes, dexterity: 20 } };
    const { state, context } = start([caster, target], [20, 1, 1], {
      ...abilities,
      blast: { ...abilities.blast, effects: [{ ...abilities.blast.effects[0], onSave: 'NONE' }] },
    });
    const result = use(state, context, 'blast');
    expect(result.events.find((event) => event.type === 'SAVING_THROW_ROLLED')).toMatchObject({
      roll: 1,
      total: 6,
      dc: 6,
      success: true,
    });
    expect(result.state.combatants['goblin'].currentHp).toBe(target.currentHp);
    context.dice.assertExhausted();
  });

  it('allows a natural 20 to fail a save', () => {
    const caster = { ...aldren, level: 20, attributes: { ...aldren.attributes, intelligence: 20 } };
    const enemy = goblin();
    const target = { ...enemy, attributes: { ...enemy.attributes, dexterity: 6 } };
    const { state, context } = start([caster, target], [20, 1, 20, 2, 3]);
    const result = use(state, context, 'blast');
    expect(result.events.find((event) => event.type === 'SAVING_THROW_ROLLED')).toMatchObject({
      roll: 20,
      total: 18,
      dc: 19,
      success: false,
    });
    expect(result.state.combatants['goblin'].currentHp).toBe(2);
    context.dice.assertExhausted();
  });
});
