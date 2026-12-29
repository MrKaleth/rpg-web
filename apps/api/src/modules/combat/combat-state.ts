import { isDeepStrictEqual } from 'node:util';
import { InternalServerErrorException, Logger, UnprocessableEntityException } from '@nestjs/common';
import {
  advanceCombat,
  getClassResources,
  combatSnapshotSchema,
  type CombatContext,
  type CombatErrorCode,
  type CombatResult,
  type CombatSnapshot,
} from '@rpg/engine';
import type { CombatStatus } from '../../generated/prisma/client.js';
import type { CombatContent } from '../content/content.service.js';

export function invalidSnapshot(
  id: string,
  reason: string,
  code = 'INVALID_COMBAT_SNAPSHOT',
): never {
  Logger.error(`Combat ${id} rejected (${code}): ${reason}`, 'CombatService');
  throw new InternalServerErrorException({ code });
}

export function readSnapshot(record: {
  id: string;
  snapshot: unknown;
  status: CombatStatus;
}): CombatSnapshot {
  const { snapshot, id, status } = record;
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
  // El abandono cambia la columna relacional y conserva el último punto de decisión.
  const expected = status === 'ABANDONED' ? 'ACTIVE' : status;
  if ((parsed.data.outcome ?? 'ACTIVE') !== expected) {
    invalidSnapshot(id, 'Combat status does not match the stored state');
  }
  return parsed.data;
}

export function checkReferences(
  id: string,
  snapshot: CombatSnapshot,
  content: CombatContent,
): void {
  const enemyIds = content.encounter.enemyIds;
  const actors = Object.values(snapshot.combatants);
  if (actors.filter((actor) => actor.side === 'ENEMY').length !== enemyIds.length) {
    invalidSnapshot(id, 'Unexpected number of enemies');
  }
  for (const [index, enemyId] of enemyIds.entries()) {
    const enemy = snapshot.combatants[`e${index + 1}`];
    const definition = content.enemies[enemyId];
    if (
      enemy?.source.type !== 'ENEMY' ||
      enemy.source.enemyId !== enemyId ||
      enemy.maxHp !== definition.maxHp ||
      enemy.level !== definition.level ||
      !isDeepStrictEqual(enemy.attributes, definition.attributes)
    ) {
      invalidSnapshot(id, 'Enemy does not match the encounter');
    }
  }
  for (const actor of actors) {
    const { source } = actor;
    const profiles = source.type === 'CHARACTER' ? content.classes : content.enemies;
    const key = source.type === 'CHARACTER' ? source.classId : source.enemyId;
    if (!Object.hasOwn(profiles, key)) invalidSnapshot(id, 'Unknown participant profile');
    const profile = profiles[key];
    const limits = Object.fromEntries(
      Object.entries(actor.resources).map(([resourceId, resource]) => [resourceId, resource.max]),
    );
    if (
      actor.armorClass !== profile.armorClass ||
      !isDeepStrictEqual(actor.abilities, profile.abilities) ||
      !isDeepStrictEqual(actor.savingThrowProficiencies, profile.savingThrowProficiencies) ||
      !isDeepStrictEqual(
        limits,
        source.type === 'CHARACTER'
          ? getClassResources(source.classId, actor.level)
          : profile.resourceLimits,
      )
    ) {
      invalidSnapshot(id, 'Inconsistent participant profile');
    }
    for (const effect of actor.effects) {
      const ability = content.abilities[effect.abilityId];
      if (
        !Object.hasOwn(content.abilities, effect.abilityId) ||
        !ability.effects.some(
          (item) =>
            item.type === 'STAT_MODIFIER' &&
            item.stat === effect.stat &&
            item.value === effect.value &&
            item.durationTurns >= effect.remainingTurns,
        )
      )
        invalidSnapshot(id, 'Inconsistent active effect');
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
  const publicCode = code === 'MAX_ADVANCE_STEPS_EXCEEDED' ? code : 'COMBAT_ENGINE_ERROR';
  throw new InternalServerErrorException({ code: publicCode }, { cause });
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
      throw new UnprocessableEntityException({ code: 'PARTY_NOT_READY' });
    }
    engineFailure(code);
  }

  const next = run(() => advanceCombat(result.state, context));
  if (!next.ok) engineFailure(next.error.code);
  const parsed = combatSnapshotSchema.safeParse(next.state);
  if (!parsed.success) engineFailure('INVALID_ENGINE_OUTPUT');
  return { snapshot: parsed.data, events: [...result.events, ...next.events] };
}
