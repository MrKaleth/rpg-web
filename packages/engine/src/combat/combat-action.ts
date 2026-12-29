import { z } from 'zod';
import type { DiceRoller } from '../dice/dice.js';
import { identifier, type AbilityDefinition, type AbilityId } from '../schemas/ability.js';

export const combatActionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('USE_ABILITY'),
    actorId: identifier,
    abilityId: identifier,
    targetIds: z.array(identifier),
  }),
  z.strictObject({ type: z.literal('END_TURN'), actorId: identifier }),
]);
export type CombatAction = z.infer<typeof combatActionSchema>;

export interface CombatContext {
  readonly abilities: Readonly<Record<AbilityId, AbilityDefinition>>;
  readonly dice: DiceRoller;
}
