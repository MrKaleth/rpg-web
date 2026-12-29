import { describe, expect, it } from 'vitest';
import {
  advanceCombat,
  effectiveArmorClass,
  executeAction,
  type CombatContext,
  type CombatState,
} from '../src/index.js';
import { abilities, dario, goblin, lyra, skeleton } from './fixtures/combat.js';
import { start, unwrap, use } from './helpers/combat.js';

function pass(state: CombatState, context: CombatContext) {
  const actorId = state.initiativeOrder[state.turnIndex];
  const end = unwrap(executeAction(state, { type: 'END_TURN', actorId }, context));
  return unwrap(advanceCombat(end.state, context));
}

describe('temporary effects', () => {
  it('exposes the same effective AC for presentation and attack resolution', () => {
    const { state, context } = start([lyra, goblin()], [20, 1, 12]);
    const cast = use(state, context, 'protect', 'lyra');
    const armorClass = effectiveArmorClass(cast.state.combatants['lyra']);
    expect(armorClass).toBe(17);
    const { events } = unwrap(advanceCombat(cast.state, context));
    expect(events.find((event) => event.type === 'ATTACK_ROLLED')).toMatchObject({ armorClass });
    expect(effectiveArmorClass(state.combatants['lyra'])).toBe(15);
  });

  it('protects the caster for two complete turns, then restores the effective AC', () => {
    const { state, context } = start([lyra, goblin()], [20, 1, 12, 12, 12, 1]);
    const cast = use(state, context, 'protect', 'lyra');
    const [effect] = cast.state.combatants['lyra'].effects;
    expect(effect).toMatchObject({
      abilityId: 'protect',
      sourceId: 'lyra',
      stat: 'ARMOR_CLASS',
      value: 2,
      remainingTurns: 2,
    });
    expect(cast.events).toContainEqual(
      expect.objectContaining({ type: 'EFFECT_APPLIED', targetId: 'lyra', effect }),
    );

    const next = unwrap(advanceCombat(cast.state, context));
    expect(next.state.combatants['lyra']).toMatchObject({
      armorClass: 15,
      effects: [{ remainingTurns: 2 }],
    });
    expect(next.events.find((event) => event.type === 'ATTACK_ROLLED')).toMatchObject({
      total: 15,
      armorClass: 17,
      hit: false,
    });

    const first = pass(next.state, context);
    expect(first.state.combatants['lyra'].effects).toMatchObject([{ remainingTurns: 1 }]);
    const second = pass(first.state, context);
    expect(second.state.combatants['lyra'].effects).toEqual([]);
    expect(second.events.filter((event) => event.type === 'EFFECT_EXPIRED')).toEqual([
      { type: 'EFFECT_EXPIRED', targetId: 'lyra', effectId: effect.id },
    ]);
    expect(second.events.find((event) => event.type === 'ATTACK_ROLLED')).toMatchObject({
      total: 15,
      armorClass: 15,
      hit: true,
    });
    context.dice.assertExhausted();
  });

  it('reduces enemy attack rolls and refreshes the same modifier without stacking it', () => {
    const { state, context } = start([lyra, goblin()], [20, 1, 13, 12, 13]);
    const cast = use(state, context, 'curse', 'goblin');
    const next = unwrap(advanceCombat(cast.state, context));
    expect(next.events.find((event) => event.type === 'ATTACK_ROLLED')).toMatchObject({
      roll: 12,
      modifier: 1,
      total: 13,
      hit: false,
    });
    expect(next.state.combatants['goblin'].effects).toMatchObject([
      { stat: 'ATTACK_BONUS', value: -2, remainingTurns: 1 },
    ]);

    const stronger = {
      ...abilities.curse,
      effects: [{ ...abilities.curse.effects[0], value: -3 }],
    };
    const renewed = use(
      next.state,
      { ...context, abilities: { ...abilities, curse: stronger } },
      'curse',
      'goblin',
    );
    expect(renewed.state.combatants['goblin'].effects).toMatchObject([
      { stat: 'ATTACK_BONUS', value: -3, remainingTurns: 2 },
    ]);
    expect(renewed.events.filter((event) => event.type === 'EFFECT_APPLIED')).toHaveLength(1);
    context.dice.assertExhausted();
  });

  it('prevents a debuff when the save equals the DC', () => {
    const { state, context } = start([lyra, goblin()], [20, 1, 14]);
    const cast = use(state, context, 'curse', 'goblin');
    expect(cast.state.combatants['goblin'].effects).toEqual([]);
    expect(cast.events.some((event) => event.type === 'EFFECT_APPLIED')).toBe(false);
    context.dice.assertExhausted();
  });

  it('includes active saving throw penalties without changing the base attribute', () => {
    const caster = { ...lyra, abilities: ['weaken', 'curse'] };
    const { state, context } = start([caster, goblin()], [20, 1, 1, 14], {
      ...abilities,
      weaken: {
        ...abilities.curse,
        id: 'weaken',
        resolution: { type: 'AUTOMATIC' },
        effects: [{ ...abilities.curse.effects[0], stat: 'SAVING_THROW_BONUS' }],
      },
    });
    const weakened = use(state, context, 'weaken', 'goblin');
    const next = unwrap(advanceCombat(weakened.state, context));
    const cast = use(next.state, context, 'curse', 'goblin');
    expect(cast.state.combatants['goblin'].attributes.wisdom).toBe(8);
    expect(cast.events.find((event) => event.type === 'SAVING_THROW_ROLLED')).toMatchObject({
      roll: 14,
      modifier: -3,
      total: 11,
      success: false,
    });
    context.dice.assertExhausted();
  });

  it('stacks modifiers from different abilities and clears them at victory', () => {
    const caster = { ...lyra, abilities: ['protect', 'ward', 'slash'] };
    const { state, context } = start([caster, goblin()], [20, 1, 1, 15, 15, 7], {
      ...abilities,
      ward: { ...abilities.protect, id: 'ward' },
    });
    const protectedCaster = use(state, context, 'protect', 'lyra');
    const next = unwrap(advanceCombat(protectedCaster.state, context));
    const warded = use(next.state, context, 'ward', 'lyra');
    const stacked = unwrap(advanceCombat(warded.state, context));
    expect(stacked.state.combatants['lyra'].effects).toHaveLength(2);
    expect(stacked.events.find((event) => event.type === 'ATTACK_ROLLED')).toMatchObject({
      total: 18,
      armorClass: 19,
      hit: false,
    });

    const victory = use(stacked.state, context, 'slash', 'goblin');
    expect(victory.state.outcome).toBe('VICTORY');
    expect(victory.state.combatants['lyra'].effects).toEqual([]);
    context.dice.assertExhausted();
  });

  it('resolves damage and a temporary modifier in definition order on a single hit', () => {
    const { state, context } = start([dario, skeleton()], [20, 1, 8, 3]);
    const result = use(state, context, 'crushingBlow', 'skeleton');
    expect(result.events.map((event) => event.type)).toEqual([
      'ABILITY_USED',
      'ATTACK_ROLLED',
      'DAMAGE_DEALT',
      'EFFECT_APPLIED',
    ]);
    expect(result.state.combatants['skeleton']).toMatchObject({
      currentHp: 7,
      armorClass: 13,
      effects: [{ stat: 'ARMOR_CLASS', value: -1, remainingTurns: 2 }],
    });
    context.dice.assertExhausted();
  });
});
