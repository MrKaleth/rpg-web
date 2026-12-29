import { availableUses } from '../abilities/options.js';
import type { CombatAction, CombatContext } from '../combat/combat-action.js';
import type { AbilityDefinition } from '../schemas/ability.js';
import type { Combatant, CombatState } from '../schemas/combat-state.js';

function offensive({ targeting, effects }: AbilityDefinition): boolean {
  return (
    (targeting === 'SINGLE_ENEMY' || targeting === 'ALL_ENEMIES') &&
    effects.some(
      (effect) => effect.type === 'DAMAGE' || (effect.type === 'STAT_MODIFIER' && effect.value < 0),
    )
  );
}

export function chooseAction(
  state: CombatState,
  actor: Combatant,
  context: CombatContext,
): CombatAction {
  const options = availableUses(state, actor, context);
  const first = options.find((option) => offensive(context.abilities[option.abilityId]));
  if (!first) return { type: 'END_TURN', actorId: actor.id };
  if (!first.targetIds.length) return first;

  // Las opciones de una misma habilidad ya siguen el orden de iniciativa.
  let best = first;
  for (const option of options) {
    if (option.abilityId !== first.abilityId) continue;
    if (
      state.combatants[option.targetIds[0]].currentHp <
      state.combatants[best.targetIds[0]].currentHp
    ) {
      best = option;
    }
  }
  return best;
}
