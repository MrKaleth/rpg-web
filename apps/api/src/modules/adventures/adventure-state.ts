import { isDeepStrictEqual } from 'node:util';
import { Logger } from '@nestjs/common';
import type { Combatant, CombatSnapshot } from '@rpg/engine';
import { checkReferences, invalidSnapshot, readSnapshot } from '../combat/combat-state.js';
import type { AdventureDefinition, ContentService } from '../content/content.service.js';
import { planReward, readReceipt } from '../rewards/reward.service.js';
import type { RunRecord } from './adventure-run.repository.js';
import type { RunPhase } from './dto/adventure-response.dto.js';

export function encounterStatus(snapshot: CombatSnapshot, index: number, total: number) {
  if (!Number.isInteger(index) || !Number.isInteger(total) || index < 0 || index >= total) {
    invalidSnapshot('unknown', 'Invalid encounter position');
  }
  switch (snapshot.outcome) {
    case null:
      return { status: 'ACTIVE', runStatus: 'ACTIVE', runPhase: 'IN_COMBAT' } as const;
    case 'DEFEAT':
      return { status: 'DEFEAT', runStatus: 'FAILED', runPhase: 'FAILED' } as const;
    case 'VICTORY':
      return index + 1 === total
        ? ({ status: 'VICTORY', runStatus: 'COMPLETED', runPhase: 'COMPLETED' } as const)
        : ({ status: 'VICTORY', runStatus: 'ACTIVE', runPhase: 'BETWEEN_ENCOUNTERS' } as const);
  }
}

type Player = Combatant & { source: Extract<Combatant['source'], { type: 'CHARACTER' }> };

function players(snapshot: CombatSnapshot) {
  return Object.values(snapshot.combatants)
    .filter((actor): actor is Player => actor.source.type === 'CHARACTER')
    .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
}

function roster(snapshot: CombatSnapshot) {
  return players(snapshot).map(({ id, source, name, level, maxHp, attributes }) => ({
    id,
    source,
    name,
    level,
    maxHp,
    attributes,
  }));
}

export function inspectRun(record: RunRecord, content: ContentService) {
  const latest = record.combats.at(-1);
  if (!latest) invalidSnapshot(record.id, 'Run has no encounters');
  let adventure: AdventureDefinition;
  try {
    adventure = content.adventure(record.adventureId, record.contentVersion);
  } catch (error) {
    Logger.error(`Combat ${latest.id} has no matching content`, 'CombatService');
    throw error;
  }

  const total = adventure.encounters.length;
  const ids = new Set<string>();
  const combats = record.combats.map((combat, index) => {
    if (
      combat.encounterIndex !== index ||
      index >= total ||
      combat.encounterId !== adventure.encounters[index].id ||
      ids.has(combat.id) ||
      !Number.isInteger(combat.version) ||
      combat.version < 0 ||
      (index < record.combats.length - 1 && combat.status !== 'VICTORY')
    )
      invalidSnapshot(combat.id, 'Inconsistent encounter history');
    ids.add(combat.id);
    const snapshot = readSnapshot(combat);
    checkReferences(combat.id, snapshot, content.encounter(adventure, index));
    return { ...combat, snapshot };
  });

  // El primer combate fija la composición, con independencia de la iniciativa y las reservas actuales.
  const initial = roster(combats[0].snapshot);
  // Solo un intento en curso exige pertenencia actual. Una vez cerrado,
  // su historial permanece legible aunque cambie la composición del grupo.
  const members = new Map(record.party.characters.map(({ id, classId }) => [id, classId]));
  const seen = new Set<string>();
  for (const { source } of initial) {
    if (
      seen.has(source.characterId) ||
      (record.status === 'ACTIVE' && members.get(source.characterId) !== source.classId)
    )
      invalidSnapshot(combats[0].id, 'Unknown, duplicate or incompatible character');
    seen.add(source.characterId);
  }
  for (const combat of combats.slice(1)) {
    if (!isDeepStrictEqual(initial, roster(combat.snapshot))) {
      invalidSnapshot(combat.id, 'Party changed between encounters');
    }
  }

  const last = combats[combats.length - 1];
  const expected = encounterStatus(last.snapshot, last.encounterIndex, total);
  let runPhase: RunPhase = expected.runPhase;
  if (
    (record.finishedAt === null) !== (record.status === 'ACTIVE') ||
    (record.finishedAt && record.finishedAt < record.startedAt)
  ) {
    invalidSnapshot(last.id, 'Inconsistent run dates');
  }
  if (record.status === 'ABANDONED') {
    if (last.status !== 'ABANDONED' && expected.runPhase !== 'BETWEEN_ENCOUNTERS') {
      invalidSnapshot(last.id, 'Inconsistent abandoned run');
    }
    runPhase = 'ABANDONED';
  } else if (last.status !== expected.status || record.status !== expected.runStatus) {
    invalidSnapshot(last.id, 'Inconsistent run status');
  }
  const originalPlayers = players(combats[0].snapshot);
  const expectedReward =
    runPhase === 'COMPLETED' ? planReward(adventure.rewards, originalPlayers) : null;
  const grantedRewards = readReceipt(expectedReward, record.reward);
  return {
    record,
    adventure,
    runPhase,
    combats,
    last,
    originalPlayers,
    players: players(last.snapshot),
    grantedRewards,
  };
}

// Misma política para una apertura resuelta automáticamente y una decisión del jugador.
export function encounterResult(
  adventure: AdventureDefinition,
  index: number,
  snapshot: CombatSnapshot,
) {
  const { status, runStatus, runPhase } = encounterStatus(
    snapshot,
    index,
    adventure.encounters.length,
  );
  const reward =
    runStatus === 'COMPLETED' ? planReward(adventure.rewards, players(snapshot)) : null;
  return {
    runPhase,
    write: {
      adventureId: adventure.adventureId,
      contentVersion: adventure.contentVersion,
      encounterId: adventure.encounters[index].id,
      snapshot,
      status,
      runStatus,
      reward,
    },
  };
}
