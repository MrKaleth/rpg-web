import { chooseAction } from '../ai/choose-action.js';
import { tickEffects } from '../effects/modifiers.js';
import type { CombatState } from '../schemas/combat-state.js';
import type { CombatContext } from './combat-action.js';
import type { CombatEvent } from './combat-event.js';
import { CombatError, transition, type CombatResult } from './combat-result.js';
import { resolveAction } from './execute-action.js';
import { activeCombatant, validateState } from './validation.js';

export const MAX_ADVANCE_STEPS = 100;

function nextParticipant(state: CombatState, events: CombatEvent[]): CombatState {
  const turnIndex = (state.turnIndex + 1) % state.initiativeOrder.length;
  const round = turnIndex === 0 ? state.round + 1 : state.round;
  if (!Number.isSafeInteger(round)) throw new CombatError('INVALID_COMBAT_STATE');
  if (turnIndex === 0) events.push({ type: 'ROUND_STARTED', round });
  return { ...state, phase: 'TURN_START', turnIndex, round };
}

function step(state: CombatState, context: CombatContext, events: CombatEvent[]): CombatState {
  const actor = activeCombatant(state);
  const actorId = actor.id;
  switch (state.phase) {
    case 'TURN_START': {
      if (!actor.currentHp) return nextParticipant(state, events);
      const ready = { ...actor, actionEconomy: { actions: 1 } };
      events.push({ type: 'TURN_STARTED', actorId, round: state.round });
      return {
        ...state,
        combatants: { ...state.combatants, [actorId]: ready },
        phase: actor.side === 'PLAYER' ? 'AWAITING_ACTION' : 'RESOLVING_ACTION',
      };
    }
    case 'RESOLVING_ACTION':
      if (actor.side !== 'ENEMY') throw new CombatError('INVALID_COMBAT_PHASE');
      return resolveAction(state, chooseAction(state, actor, context), context, events);
    case 'TURN_END': {
      const updated = tickEffects(actor, events);
      events.push({ type: 'TURN_ENDED', actorId, round: state.round });
      const combatants =
        updated === actor ? state.combatants : { ...state.combatants, [actorId]: updated };
      return nextParticipant({ ...state, combatants }, events);
    }
    default:
      throw new CombatError('INVALID_COMBAT_PHASE');
  }
}

export function advanceCombat(state: CombatState, context: CombatContext): CombatResult {
  return transition((events) => {
    validateState(state, context);
    let next = state;
    let steps = 0;
    while (next.phase !== 'AWAITING_ACTION' && next.phase !== 'FINISHED') {
      if (steps >= MAX_ADVANCE_STEPS) throw new CombatError('MAX_ADVANCE_STEPS_EXCEEDED');
      next = step(next, context, events);
      steps++;
    }
    return next;
  });
}
