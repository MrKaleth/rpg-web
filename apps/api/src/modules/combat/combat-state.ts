import {
  ConflictException,
  InternalServerErrorException,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  advanceCombat,
  combatSnapshotSchema,
  type CombatContext,
  type CombatErrorCode,
  type CombatResult,
  type CombatSnapshot,
} from '@rpg/engine';
import type { CombatContent } from '../content/content.service.js';
import type { CombatRecord } from './combat.repository.js';

// En el entrenamiento solo hay un encuentro. La progresión entre encuentros sustituirá esta decisión.
export function trainingStatus(snapshot: CombatSnapshot) {
  const status = snapshot.outcome ?? 'ACTIVE';
  const runStatus = { ACTIVE: 'ACTIVE', VICTORY: 'COMPLETED', DEFEAT: 'FAILED' } as const;
  return { status, runStatus: runStatus[status] } as const;
}

function invalidSnapshot(id: string, reason: string, code = 'INVALID_COMBAT_SNAPSHOT'): never {
  Logger.error(`Combat ${id} rejected (${code}): ${reason}`, 'CombatService');
  throw new InternalServerErrorException({ code });
}

export function readSnapshot(record: CombatRecord): CombatSnapshot {
  const { snapshot, id, adventureRun } = record;
  const parsed = combatSnapshotSchema.safeParse(snapshot);
  if (!parsed.success) {
    if (
      snapshot &&
      typeof snapshot === 'object' &&
      'schemaVersion' in snapshot &&
      typeof snapshot['schemaVersion'] === 'number' &&
      snapshot['schemaVersion'] !== combatSnapshotSchema.shape.schemaVersion.value
    ) {
      invalidSnapshot(
        id,
        `schemaVersion ${snapshot['schemaVersion']}`,
        'UNSUPPORTED_SNAPSHOT_VERSION',
      );
    }
    const issue = parsed.error.issues[0];
    invalidSnapshot(id, `${issue.code} at ${issue.path.join('.') || 'root'}`);
  }
  const { status, runStatus } = trainingStatus(parsed.data);
  if (
    record.status !== status ||
    adventureRun.status !== runStatus ||
    (adventureRun.finishedAt === null) !== (runStatus === 'ACTIVE') ||
    record.encounterIndex !== 0
  ) {
    invalidSnapshot(id, 'Inconsistent combat, encounter or adventure status');
  }
  return parsed.data;
}

export function checkReferences(
  id: string,
  snapshot: CombatSnapshot,
  content: CombatContent,
): void {
  for (const actor of Object.values(snapshot.combatants)) {
    const { source } = actor;
    const profiles = source.type === 'CHARACTER' ? content.classes : content.enemies;
    const key = source.type === 'CHARACTER' ? source.classId : source.enemyId;
    if (
      !Object.hasOwn(profiles, key) ||
      actor.abilities.length !== profiles[key].abilities.length ||
      actor.abilities.some((ability, index) => ability !== profiles[key].abilities[index])
    ) {
      invalidSnapshot(id, 'Unknown participant profile or ability');
    }
  }
}

const illegalDecisions: readonly CombatErrorCode[] = [
  'UNKNOWN_ABILITY',
  'ABILITY_NOT_KNOWN',
  'INVALID_TARGET',
  'INVALID_TARGET_COUNT',
  'INSUFFICIENT_ACTIONS',
  'INSUFFICIENT_RESOURCES',
];

function engineFailure(code: string, cause?: unknown): never {
  Logger.error(`Combat engine failed (${code})`, 'CombatService');
  throw new InternalServerErrorException({ code: 'COMBAT_ENGINE_ERROR' }, { cause });
}

function run(operation: () => CombatResult): CombatResult {
  try {
    return operation();
  } catch (error) {
    engineFailure('UNEXPECTED_ERROR', error);
  }
}

// La operación y todo el avance automático constituyen una única revisión persistible.
export function resolveTurn(
  operation: () => CombatResult,
  context: CombatContext,
  combatId?: string,
) {
  const result = run(operation);
  if (!result.ok) {
    const { code } = result.error;
    if (combatId && illegalDecisions.includes(code))
      throw new UnprocessableEntityException({ code });
    if (code === 'INVALID_COMBAT_STATE') {
      if (combatId) invalidSnapshot(combatId, 'Engine rejected stored state');
      throw new ConflictException({ code: 'PARTY_NOT_READY' });
    }
    engineFailure(code);
  }

  const next = run(() => advanceCombat(result.state, context));
  if (!next.ok) engineFailure(next.error.code);
  const parsed = combatSnapshotSchema.safeParse(next.state);
  if (!parsed.success) engineFailure('INVALID_ENGINE_OUTPUT');
  return { snapshot: parsed.data, events: [...result.events, ...next.events] };
}
