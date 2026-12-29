import { availableUses } from '../abilities/options.js';
import type { CombatState } from '../schemas/combat-state.js';
import type { CombatAction, CombatContext } from './combat-action.js';
import { CombatError } from './combat-result.js';
import { activeCombatant, validateState } from './validation.js';

export function getAvailableActions(state: CombatState, context: CombatContext): CombatAction[] {
  try {
    validateState(state, context);
  } catch (error) {
    if (error instanceof CombatError) return [];
    throw error;
  }
  if (state.phase !== 'AWAITING_ACTION') return [];
  const actor = activeCombatant(state);
  return [...availableUses(state, actor, context), { type: 'END_TURN', actorId: actor.id }];
}
