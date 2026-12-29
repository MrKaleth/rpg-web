import { z } from 'zod';
import { CombatError } from '../combat/combat-result.js';

export interface DiceRoller {
  roll(sides: number): number;
}

export const diceSchema = z.strictObject({
  count: z.int().min(1).max(100),
  sides: z.int().min(2).max(1000),
});
export type DiceExpression = z.infer<typeof diceSchema>;

export function rollDice(dice: DiceRoller, expression: DiceExpression): number[] {
  if (!diceSchema.safeParse(expression).success) throw new CombatError('INVALID_DICE_RESULT');
  const { count, sides } = expression;
  return Array.from({ length: count }, () => {
    const value = dice.roll(sides);
    if (!Number.isInteger(value) || value < 1 || value > sides) {
      throw new CombatError('INVALID_DICE_RESULT');
    }
    return value;
  });
}

export function rollD20(dice: DiceRoller): number {
  return rollDice(dice, { count: 1, sides: 20 })[0];
}
