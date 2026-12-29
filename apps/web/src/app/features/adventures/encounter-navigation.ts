import type { CombatResponse } from '../combat/models/combat.model';
import type { EncounterResponseDto } from './models/adventure.model';

// El Router entrega info por referencia. Solo esta navegación interna puede crear el sobre.
class EncounterNavigation {
  constructor(private response: EncounterResponseDto | null) {}

  take(combatId: string | null): CombatResponse | null {
    const response = this.response;
    this.response = null;
    if (!combatId || !response?.run?.lastCombat || !response.combat) return null;
    const { run, combat } = response;
    const { state } = combat;
    if (
      combat.combatId !== combatId ||
      run.lastCombat.id !== combatId ||
      !run.id ||
      run.id !== combat.adventureRunId ||
      !run.adventureId ||
      run.adventureId !== combat.adventureId ||
      run.lastCombat.encounterIndex !== combat.encounterIndex ||
      run.lastCombat.encounterId !== combat.encounter?.id ||
      run.lastCombat.version !== combat.version ||
      run.lastCombat.status !== combat.status ||
      run.runPhase !== combat.runPhase ||
      !state?.combatants ||
      !Array.isArray(state.initiativeOrder) ||
      !state.initiativeOrder.length ||
      !state.initiativeOrder.every((id) => state.combatants[id]?.id === id) ||
      !Array.isArray(combat.availableActions) ||
      !Array.isArray(combat.events) ||
      !combat.events.length ||
      !combat.events.every((event) => typeof event?.type === 'string')
    )
      return null;
    return combat;
  }
}

export function encounterInfo(response: EncounterResponseDto): unknown {
  return new EncounterNavigation(response);
}

export function readEncounterInfo(info: unknown, combatId: string | null): CombatResponse | null {
  return info instanceof EncounterNavigation ? info.take(combatId) : null;
}
