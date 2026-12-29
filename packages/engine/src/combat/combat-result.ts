import type { CombatState } from '../schemas/combat-state.js';
import type { CombatEvent } from './combat-event.js';

export type CombatErrorCode =
  | 'INVALID_COMBAT_STATE'
  | 'INVALID_COMBAT_PHASE'
  | 'COMBAT_ALREADY_FINISHED'
  | 'INVALID_ACTION'
  | 'INVALID_ACTOR'
  | 'NOT_ACTOR_TURN'
  | 'ACTOR_INCAPACITATED'
  | 'UNKNOWN_ABILITY'
  | 'INVALID_ABILITY'
  | 'ABILITY_NOT_KNOWN'
  | 'INVALID_TARGET'
  | 'INVALID_TARGET_COUNT'
  | 'INSUFFICIENT_ACTIONS'
  | 'INSUFFICIENT_RESOURCES'
  | 'INVALID_DICE_RESULT'
  | 'MAX_ADVANCE_STEPS_EXCEEDED';

export type CombatResult =
  | { ok: true; state: CombatState; events: CombatEvent[] }
  | { ok: false; error: { code: CombatErrorCode } };

export class CombatError extends Error {
  constructor(readonly code: CombatErrorCode) {
    super(code);
  }
}

// Los eventos se publican junto al nuevo estado solo si la operación se completa.
export function transition(run: (events: CombatEvent[]) => CombatState): CombatResult {
  const events: CombatEvent[] = [];
  try {
    return { ok: true, state: run(events), events };
  } catch (error) {
    if (!(error instanceof CombatError)) throw error;
    return { ok: false, error: { code: error.code } };
  }
}
