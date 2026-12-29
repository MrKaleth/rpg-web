import { abilityDefinitionSchema } from '../schemas/ability.js';
import {
  combatStateSchema,
  type CombatantInput,
  type CombatState,
} from '../schemas/combat-state.js';
import type { CombatContext } from './combat-action.js';
import { CombatError } from './combat-result.js';

export function validateAbilities(
  participants: CombatantInput[],
  { abilities }: CombatContext,
): void {
  const ids = new Set(participants.flatMap((actor) => actor.abilities));
  for (const id of ids) {
    if (!Object.hasOwn(abilities, id)) throw new CombatError('UNKNOWN_ABILITY');
    const definition = abilityDefinitionSchema.safeParse(abilities[id]);
    if (!definition.success || definition.data.id !== id) throw new CombatError('INVALID_ABILITY');
  }
}

export function validateState(state: CombatState, context: CombatContext): void {
  if (!combatStateSchema.safeParse(state).success) throw new CombatError('INVALID_COMBAT_STATE');
  if (state.phase === 'AWAITING_ACTION' && !activeCombatant(state).actionEconomy.actions) {
    throw new CombatError('INSUFFICIENT_ACTIONS');
  }
  const actors = Object.values(state.combatants);
  validateAbilities(actors, context);
  for (const actor of actors) {
    for (const effect of actor.effects) {
      const { effects } = context.abilities[effect.abilityId];
      if (
        !effects.some(
          (item) =>
            item.type === 'STAT_MODIFIER' &&
            item.stat === effect.stat &&
            item.durationTurns >= effect.remainingTurns,
        )
      ) {
        throw new CombatError('INVALID_COMBAT_STATE');
      }
    }
  }
}

export function activeCombatant(state: CombatState) {
  return state.combatants[state.initiativeOrder[state.turnIndex]];
}
