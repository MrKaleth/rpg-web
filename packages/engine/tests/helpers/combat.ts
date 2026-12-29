import {
  advanceCombat,
  createCombat,
  executeAction,
  type AbilityDefinition,
  type CombatantInput,
  type CombatContext,
  type CombatResult,
  type CombatState,
} from '../../src/index.js';
import { abilities as fixtures } from '../fixtures/combat.js';
import { SequenceDiceRoller } from './sequence-dice-roller.js';

export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function unwrap(result: CombatResult) {
  if (!result.ok) throw new Error(result.error.code);
  return result;
}

export function start(
  participants: readonly CombatantInput[],
  rolls: readonly number[],
  abilities: Record<string, AbilityDefinition> = fixtures,
) {
  const context = { abilities, dice: new SequenceDiceRoller(rolls) };
  const initial = unwrap(createCombat(participants, context));
  const { state } = unwrap(advanceCombat(initial.state, context));
  return { state, context };
}

export function use(
  state: CombatState,
  context: CombatContext,
  abilityId: string,
  ...targetIds: string[]
) {
  const actorId = state.initiativeOrder[state.turnIndex];
  return unwrap(
    executeAction(state, { type: 'USE_ABILITY', actorId, abilityId, targetIds }, context),
  );
}
