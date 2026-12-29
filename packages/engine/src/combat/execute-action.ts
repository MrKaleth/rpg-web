import { availableUses } from '../abilities/options.js';
import { resolveAbility } from '../abilities/resolve-ability.js';
import type { CombatState } from '../schemas/combat-state.js';
import { combatActionSchema, type CombatAction, type CombatContext } from './combat-action.js';
import type { CombatEvent } from './combat-event.js';
import { CombatError, transition, type CombatResult } from './combat-result.js';
import { activeCombatant, validateState } from './validation.js';

function finishIfDecided(state: CombatState, events: CombatEvent[]): CombatState {
  const actors = Object.values(state.combatants);
  const players = actors.some((actor) => actor.side === 'PLAYER' && actor.currentHp > 0);
  const enemies = actors.some((actor) => actor.side === 'ENEMY' && actor.currentHp > 0);
  if (players && enemies) return state;

  const outcome = players ? 'VICTORY' : 'DEFEAT';
  const combatants = { ...state.combatants };
  for (const actor of actors) {
    if (actor.effects.length || actor.actionEconomy.actions) {
      combatants[actor.id] = { ...actor, effects: [], actionEconomy: { actions: 0 } };
    }
  }
  events.push({ type: 'COMBAT_ENDED', outcome });
  return { ...state, combatants, phase: 'FINISHED', outcome };
}

function endTurn(state: CombatState): CombatState {
  const actor = activeCombatant(state);
  if (!actor.actionEconomy.actions) return { ...state, phase: 'TURN_END' };
  const ended = { ...actor, actionEconomy: { actions: 0 } };
  return { ...state, phase: 'TURN_END', combatants: { ...state.combatants, [actor.id]: ended } };
}

export function resolveAction(
  state: CombatState,
  action: CombatAction,
  context: CombatContext,
  events: CombatEvent[],
): CombatState {
  if (!Object.hasOwn(state.combatants, action.actorId)) throw new CombatError('INVALID_ACTOR');
  const actor = state.combatants[action.actorId];
  if (!actor.currentHp) throw new CombatError('ACTOR_INCAPACITATED');
  if (actor !== activeCombatant(state)) throw new CombatError('NOT_ACTOR_TURN');

  if (action.type === 'END_TURN') return endTurn(state);
  const resolving: CombatState = { ...state, phase: 'RESOLVING_ACTION' };
  const resolved = resolveAbility(resolving, actor, action, context, events);
  const next = finishIfDecided(resolved, events);
  if (next.phase === 'FINISHED') return next;

  const current = activeCombatant(next);
  if (
    current.currentHp &&
    current.actionEconomy.actions &&
    availableUses(next, current, context).length
  ) {
    return { ...next, phase: current.side === 'PLAYER' ? 'AWAITING_ACTION' : 'RESOLVING_ACTION' };
  }
  return endTurn(next);
}

export function executeAction(
  state: CombatState,
  action: CombatAction,
  context: CombatContext,
): CombatResult {
  return transition((events) => {
    validateState(state, context);
    if (state.phase === 'FINISHED') throw new CombatError('COMBAT_ALREADY_FINISHED');
    if (state.phase !== 'AWAITING_ACTION') throw new CombatError('INVALID_COMBAT_PHASE');
    const parsed = combatActionSchema.safeParse(action);
    if (!parsed.success) throw new CombatError('INVALID_ACTION');
    return resolveAction(state, parsed.data, context, events);
  });
}
