import { transitionParty } from '@rpg/engine';
import { invalidSnapshot } from '../combat/combat-state.js';
import type { inspectRun } from './adventure-state.js';
import type {
  AdventureRunResponseDto,
  RunOperation,
  RunPhase,
} from './dto/adventure-response.dto.js';

const operations: Record<RunPhase, RunOperation[]> = {
  IN_COMBAT: ['RESUME_COMBAT', 'ABANDON'],
  BETWEEN_ENCOUNTERS: ['CONTINUE', 'ABANDON'],
  COMPLETED: ['VIEW_RESULT'],
  FAILED: ['VIEW_RESULT'],
  ABANDONED: ['VIEW_RESULT'],
};

export class AdventureMapper {
  static toResponse(run: ReturnType<typeof inspectRun>): AdventureRunResponseDto {
    const { record, adventure, runPhase, combats, last, players } = run;
    const { id, status, version, encounterIndex, encounterId } = last;
    const nextHp = new Map<string, number>();
    let nextEncounter: AdventureRunResponseDto['nextEncounter'] = null;
    if (runPhase === 'BETWEEN_ENCOUNTERS') {
      const transition = transitionParty(last.snapshot);
      if (!transition.ok) invalidSnapshot(id, 'Invalid party transition');
      for (const player of transition.players) nextHp.set(player.id, player.currentHp);
      const next = adventure.encounters[encounterIndex + 1];
      nextEncounter = { id: next.id, name: next.name };
    }
    return {
      id: record.id,
      adventureId: record.adventureId,
      contentVersion: record.contentVersion,
      name: adventure.name,
      type: adventure.type,
      rewardPreview: adventure.rewards,
      grantedRewards: run.grantedRewards,
      status: record.status,
      runPhase,
      totalEncounters: adventure.encounters.length,
      completedEncounters: combats.filter((combat) => combat.status === 'VICTORY').length,
      activeCombatId: runPhase === 'IN_COMBAT' ? id : null,
      lastCombat: {
        id,
        status,
        version,
        encounterIndex,
        encounterId,
        name: adventure.encounters[encounterIndex].name,
      },
      nextEncounter,
      party: players.map((player) => ({
        id: player.id,
        name: player.name,
        classId: player.source.classId,
        currentHp: player.currentHp,
        maxHp: player.maxHp,
        resources: structuredClone(player.resources),
        nextHp: nextHp.get(player.id) ?? null,
      })),
      operations: [...operations[runPhase]],
      startedAt: record.startedAt.toISOString(),
      finishedAt: record.finishedAt?.toISOString() ?? null,
    };
  }
}
