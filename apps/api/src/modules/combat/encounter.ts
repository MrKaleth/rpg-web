import { createCombat, type CombatantInput, type CombatEvent, type DiceRoller } from '@rpg/engine';
import { AdventureMapper } from '../adventures/adventure.mapper.js';
import { encounterStatus, inspectRun } from '../adventures/adventure-state.js';
import type { RunRecord } from '../adventures/adventure-run.repository.js';
import type { EncounterResponseDto } from '../adventures/dto/adventure-response.dto.js';
import type { AdventureDefinition, ContentService } from '../content/content.service.js';
import { resolveTurn } from './combat-state.js';
import { CombatMapper } from './combat.mapper.js';

type Run = ReturnType<typeof inspectRun>;

export function openEncounter(
  adventure: AdventureDefinition,
  index: number,
  participants: CombatantInput[],
  dice: DiceRoller,
  previousCombatId?: string,
) {
  const context = { abilities: adventure.abilities, dice };
  const { snapshot, events } = resolveTurn(
    () => createCombat(participants, context),
    context,
    previousCombatId,
  );
  const { status, runStatus } = encounterStatus(snapshot, index, adventure.encounters.length);
  return {
    events,
    write: { encounterId: adventure.encounters[index].id, snapshot, status, runStatus },
  };
}

export function combatView(run: Run, combat: Run['last'], dice: DiceRoller) {
  const { adventure, record } = run;
  return {
    combatId: combat.id,
    adventureRunId: record.id,
    version: combat.version,
    context: { abilities: adventure.abilities, dice },
    snapshot: combat.snapshot,
    status: combat.status,
    encounter: adventure.encounters[combat.encounterIndex],
    adventure: {
      adventureId: record.adventureId,
      adventureName: adventure.name,
      adventureType: adventure.type,
      encounterIndex: combat.encounterIndex,
      totalEncounters: adventure.encounters.length,
      runPhase: run.runPhase,
      isLastCombat: combat.id === run.last.id,
    },
  };
}

// La transacción devuelve la revisión que acaba de confirmar. Solo esa respuesta lleva los eventos.
export function openedEncounter(
  record: RunRecord,
  content: ContentService,
  dice: DiceRoller,
  events: CombatEvent[],
): EncounterResponseDto {
  const run = inspectRun(record, content);
  return {
    run: AdventureMapper.toResponse(run),
    combat: CombatMapper.toResponse({ ...combatView(run, run.last, dice), events }),
  };
}
