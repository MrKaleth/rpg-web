import type {
  CombatantResponse,
  CombatDisplayState,
  CombatEvent,
  CombatResponse,
} from '../models/combat.model';

export function snapshot(response: CombatResponse): CombatDisplayState {
  const { round, activeCombatantId, initiativeOrder, combatants } = response.state;
  return structuredClone({ round, activeCombatantId, initiativeOrder, combatants });
}

export function project(state: CombatDisplayState, event: CombatEvent): CombatDisplayState {
  const update = (id: string, change: Partial<CombatantResponse>) => ({
    ...state,
    combatants: { ...state.combatants, [id]: { ...state.combatants[id], ...change } },
  });

  switch (event.type) {
    case 'ROUND_STARTED':
      return { ...state, round: event.round };
    case 'TURN_STARTED':
      return { ...state, activeCombatantId: event.actorId, round: event.round };
    case 'TURN_ENDED':
      return { ...state, activeCombatantId: null };
    case 'DAMAGE_DEALT':
    case 'HEALING_APPLIED':
      return update(event.targetId, { currentHp: event.remainingHp });
    case 'RESOURCE_SPENT': {
      const resources = state.combatants[event.actorId].resources;
      const resource = resources[event.resourceId];
      if (!resource) return state;
      return update(event.actorId, {
        resources: { ...resources, [event.resourceId]: { ...resource, current: event.remaining } },
      });
    }
    // Los eventos no indican la CA resultante ni cuándo avanza la duración de otros efectos.
    case 'EFFECT_APPLIED':
    case 'EFFECT_EXPIRED': {
      const id = event.type === 'EFFECT_APPLIED' ? event.effect.id : event.effectId;
      const effects = state.combatants[event.targetId].effects.filter((effect) => effect.id !== id);
      if (event.type === 'EFFECT_APPLIED') effects.push({ ...event.effect });
      return update(event.targetId, { effects });
    }
    default:
      return state;
  }
}
