import { describe, expect, it } from 'vitest';
import { CombatError } from '../src/combat/combat-result.js';
import { rollD20, rollDice } from '../src/dice/dice.js';
import {
  attackBonus,
  attributeModifier,
  proficiencyBonus,
  saveDifficulty,
  savingThrowBonus,
} from '../src/rules/attributes.js';
import { dario } from './fixtures/combat.js';
import { SequenceDiceRoller } from './helpers/sequence-dice-roller.js';

describe('attributes', () => {
  it.each([
    [7, -2],
    [9, -1],
    [10, 0],
    [11, 0],
    [16, 3],
    [17, 3],
  ])('rounds the modifier for a score of %i down to %i', (score, expected) => {
    expect(attributeModifier(score)).toBe(expected);
  });

  it.each([
    [1, 4, 2],
    [5, 8, 3],
    [9, 12, 4],
    [13, 16, 5],
    [17, 20, 6],
  ])('grants levels %i through %i a proficiency bonus of %i', (first, last, expected) => {
    expect(proficiencyBonus(first)).toBe(expected);
    expect(proficiencyBonus(last)).toBe(expected);
  });

  it('adds proficiency to attacks and DCs but only to trained saving throws', () => {
    const actor = {
      ...dario,
      level: 5,
      proficiencyBonus: 3,
      initiative: 12,
      effects: [],
      actionEconomy: { actions: 1 },
    };
    expect(attackBonus(actor, 'dexterity')).toBe(4);
    expect(saveDifficulty(actor, 'dexterity')).toBe(12);
    expect(savingThrowBonus(actor, 'dexterity')).toBe(1);
    expect(savingThrowBonus(actor, 'strength')).toBe(6);
  });
});

describe('dice', () => {
  it('keeps individual rolls in order and consumes exactly the requested dice', () => {
    const dice = new SequenceDiceRoller([
      { sides: 6, value: 1 },
      { sides: 6, value: 6 },
      { sides: 20, value: 20 },
    ]);
    expect(rollDice(dice, { count: 2, sides: 6 })).toEqual([1, 6]);
    expect(dice.consumed).toBe(2);
    expect(rollD20(dice)).toBe(20);
    dice.assertExhausted();
  });

  it('accepts both inclusive expression limits', () => {
    const dice = new SequenceDiceRoller([2, ...Array.from({ length: 100 }, () => 1000)]);
    expect(rollDice(dice, { count: 1, sides: 2 })).toEqual([2]);
    expect(rollDice(dice, { count: 100, sides: 1000 })).toHaveLength(100);
    dice.assertExhausted();
  });

  it.each([
    { count: 0, sides: 6 },
    { count: 1.5, sides: 6 },
    { count: 101, sides: 6 },
    { count: Infinity, sides: 6 },
    { count: 1, sides: 1 },
    { count: 1, sides: 2.5 },
    { count: 1, sides: 1001 },
    { count: 1, sides: NaN },
  ])('rejects $count dice with $sides sides before rolling', (expression) => {
    const dice = new SequenceDiceRoller([]);
    expect(() => rollDice(dice, expression)).toThrow(new CombatError('INVALID_DICE_RESULT'));
    expect(dice.consumed).toBe(0);
  });

  it.each([0, 7, 2.5, NaN, Infinity])('rejects %s returned by a d6 provider', (value) => {
    const dice = { roll: () => value };
    expect(() => rollDice(dice, { count: 1, sides: 6 })).toThrow(
      new CombatError('INVALID_DICE_RESULT'),
    );
  });
});

describe('SequenceDiceRoller', () => {
  it('detects missing, unexpected and excess requests without advancing on failure', () => {
    const dice = new SequenceDiceRoller([{ sides: 8, value: 7 }]);
    expect(() => dice.assertExhausted()).toThrow('Unconsumed dice rolls');
    expect(() => dice.roll(6)).toThrow('Expected d8, received d6');
    expect(dice.consumed).toBe(0);
    expect(dice.roll(8)).toBe(7);
    expect(() => dice.roll(8)).toThrow('Exhausted dice sequence');
    expect(dice.consumed).toBe(1);
  });

  it('reports an invalid fixture value without consuming it', () => {
    const dice = new SequenceDiceRoller([7]);
    expect(() => dice.roll(6)).toThrow('Invalid result 7 for d6');
    expect(dice.consumed).toBe(0);
  });
});
