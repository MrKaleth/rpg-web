export {
  applyNarrativeChoice,
  createNarrativeState,
  projectNarrative,
  type NarrativeProjection,
  type NarrativeTransition,
} from './narrative/narrative.js';
export { validateNarrativeGraph, type ValidatedNarrativeGraph } from './narrative/validation.js';
export { NarrativeError, type NarrativeErrorCode } from './narrative/rules.js';
export {
  narrativeClassIdSchema,
  narrativeIdSchema,
  narrativeGraphSchema,
  narrativeStateSchema,
  narrativePositionSchema,
  type NarrativeClassId,
  type NarrativeGraph,
  type NarrativeNode,
  type NarrativeChoice,
  type NarrativePredicate,
  type NarrativeEffect,
  type NarrativeState,
  type NarrativePosition,
} from './narrative/schema.js';
export {
  calculateLevelUp,
  getClassResources,
  getLevelProgress,
  ProgressionError,
  type ProgressionInput,
} from './progression/progression.js';
export { transitionParty, type PartyTransition } from './adventure/encounter-transition.js';
export { createCombat } from './combat/create-combat.js';
export { advanceCombat, MAX_ADVANCE_STEPS } from './combat/advance-combat.js';
export { executeAction } from './combat/execute-action.js';
export { getAvailableActions } from './combat/get-available-actions.js';
export { effectiveArmorClass } from './rules/attributes.js';
export {
  combatActionSchema,
  type CombatAction,
  type CombatContext,
} from './combat/combat-action.js';
export type { CombatEvent } from './combat/combat-event.js';
export type { CombatErrorCode, CombatResult } from './combat/combat-result.js';
export type { DiceRoller, DiceExpression } from './dice/dice.js';
export {
  abilityDefinitionSchema,
  type AbilityDefinition,
  type AbilityId,
  type Attribute,
  type DamageType,
  type EffectDefinition,
  type EffectId,
  type ResourceId,
} from './schemas/ability.js';
export {
  combatSnapshotSchema,
  type ActionEconomy,
  type ActiveEffect,
  type CharacterId,
  type Combatant,
  type CombatantId,
  type CombatantInput,
  type CombatOutcome,
  type CombatPhase,
  type CombatSnapshot,
  type CombatState,
} from './schemas/combat-state.js';

export function getEngineInfo() {
  return { name: '@rpg/engine' };
}
