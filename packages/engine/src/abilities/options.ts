import type { CombatAction, CombatContext } from '../combat/combat-action.js';
import type { CombatEvent } from '../combat/combat-event.js';
import { CombatError, type CombatErrorCode } from '../combat/combat-result.js';
import type { AbilityDefinition } from '../schemas/ability.js';
import type { Combatant, CombatState } from '../schemas/combat-state.js';

function costError(actor: Combatant, ability: AbilityDefinition): CombatErrorCode | null {
  if (actor.actionEconomy.actions < 1) return 'INSUFFICIENT_ACTIONS';
  const cost = ability.resourceCost;
  if (
    cost &&
    (!Object.hasOwn(actor.resources, cost.resourceId) ||
      actor.resources[cost.resourceId].current < cost.amount)
  )
    return 'INSUFFICIENT_RESOURCES';
  return null;
}

function targetOptions(state: CombatState, actor: Combatant, { targeting }: AbilityDefinition) {
  if (targeting === 'SELF') return { single: false, ids: [actor.id] };
  const allies = targeting === 'SINGLE_ALLY' || targeting === 'ALL_ALLIES';
  const ids = state.initiativeOrder.filter((id) => {
    const target = state.combatants[id];
    return target.currentHp > 0 && (target.side === actor.side) === allies;
  });
  return { single: targeting === 'SINGLE_ALLY' || targeting === 'SINGLE_ENEMY', ids };
}

type UseAbility = Extract<CombatAction, { type: 'USE_ABILITY' }>;

export function validateUse(
  state: CombatState,
  actor: Combatant,
  action: UseAbility,
  { abilities }: CombatContext,
) {
  if (!Object.hasOwn(abilities, action.abilityId)) throw new CombatError('UNKNOWN_ABILITY');
  if (!actor.abilities.includes(action.abilityId)) throw new CombatError('ABILITY_NOT_KNOWN');
  const ability = abilities[action.abilityId];
  const error = costError(actor, ability);
  if (error) throw new CombatError(error);
  const { single, ids } = targetOptions(state, actor, ability);
  if (action.targetIds.length !== (single ? 1 : 0)) throw new CombatError('INVALID_TARGET_COUNT');
  if (!ids.length || (single && !ids.includes(action.targetIds[0])))
    throw new CombatError('INVALID_TARGET');
  return { ability, targetIds: single ? [...action.targetIds] : ids };
}

export function availableUses(
  state: CombatState,
  actor: Combatant,
  { abilities }: CombatContext,
): UseAbility[] {
  const uses: UseAbility[] = [];
  for (const abilityId of actor.abilities) {
    const ability = abilities[abilityId];
    if (costError(actor, ability)) continue;
    const { single, ids } = targetOptions(state, actor, ability);
    if (!ids.length) continue;
    const choices = single ? ids.map((id) => [id]) : [[]];
    for (const targetIds of choices) {
      uses.push({ type: 'USE_ABILITY', actorId: actor.id, abilityId, targetIds });
    }
  }
  return uses;
}

export function spendCosts(
  actor: Combatant,
  ability: AbilityDefinition,
  events: CombatEvent[],
): Combatant {
  const actionEconomy = { ...actor.actionEconomy, actions: actor.actionEconomy.actions - 1 };
  if (!ability.resourceCost) return { ...actor, actionEconomy };

  const { resourceId, amount } = ability.resourceCost;
  const resource = actor.resources[resourceId];
  const current = resource.current - amount;
  events.push({
    type: 'RESOURCE_SPENT',
    actorId: actor.id,
    abilityId: ability.id,
    resourceId,
    amount,
    remaining: current,
  });
  return {
    ...actor,
    actionEconomy,
    resources: { ...actor.resources, [resourceId]: { ...resource, current } },
  };
}
