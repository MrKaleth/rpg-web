import type { AdventureType, RunPhase } from '../../adventures/models/adventure.model';

export type CombatOutcome = 'VICTORY' | 'DEFEAT';

export interface ActiveEffect {
  id: string;
  abilityId: string;
  sourceId: string;
  stat: 'ARMOR_CLASS' | 'ATTACK_BONUS' | 'SAVING_THROW_BONUS';
  value: number;
  remainingTurns: number;
}

export interface CombatantResponse {
  id: string;
  source: { type: 'CHARACTER'; classId: string } | { type: 'ENEMY'; enemyId: string };
  side: 'PLAYER' | 'ENEMY';
  name: string;
  level: number;
  initiative: number;
  currentHp: number;
  maxHp: number;
  effectiveArmorClass: number;
  resources: Record<string, { current: number; max: number }>;
  effects: ActiveEffect[];
}

export interface AbilityPresentation {
  name: string;
  description: string;
  category: 'WEAPON' | 'SPELL' | 'CLASS_FEATURE';
  targeting: 'SELF' | 'SINGLE_ALLY' | 'SINGLE_ENEMY' | 'ALL_ALLIES' | 'ALL_ENEMIES';
  actionCost: 'ACTION';
  resourceCost: { resourceId: string; amount: number } | null;
}

export interface UseAbility {
  type: 'USE_ABILITY';
  abilityId: string;
  targetIds: string[];
  ability: AbilityPresentation;
}

type EndTurn = { type: 'END_TURN' };
export type AvailableAction = UseAbility | EndTurn;
export type CombatAction = Omit<UseAbility, 'ability'> | EndTurn;

export interface ActionRequest {
  expectedVersion: number;
  action: CombatAction;
}

interface Roll {
  roll: number;
  modifier: number;
  total: number;
}

interface AbilityUse {
  actorId: string;
  abilityId: string;
}

interface Targeted extends AbilityUse {
  targetId: string;
}

interface HpChange extends Targeted {
  rolls: number[];
  modifier: number;
  amount: number;
  remainingHp: number;
}

export type CombatEvent =
  | ({ type: 'INITIATIVE_ROLLED'; actorId: string } & Roll)
  | { type: 'ROUND_STARTED'; round: number }
  | { type: 'TURN_STARTED'; actorId: string; round: number }
  | ({ type: 'ABILITY_USED'; targetIds: string[] } & AbilityUse)
  | ({ type: 'RESOURCE_SPENT'; resourceId: string; amount: number; remaining: number } & AbilityUse)
  | ({ type: 'ATTACK_ROLLED'; armorClass: number; hit: boolean; critical: boolean } & Roll &
      Targeted)
  | ({
      type: 'SAVING_THROW_ROLLED';
      attribute: 'strength' | 'dexterity' | 'constitution' | 'intelligence' | 'wisdom' | 'charisma';
      dc: number;
      success: boolean;
    } & Roll &
      Targeted)
  | ({
      type: 'DAMAGE_DEALT';
      damageType: 'SLASHING' | 'PIERCING' | 'BLUDGEONING' | 'FIRE' | 'ARCANE';
      halved: boolean;
    } & HpChange)
  | ({ type: 'HEALING_APPLIED' } & HpChange)
  | ({ type: 'EFFECT_APPLIED'; effect: ActiveEffect } & Targeted)
  | { type: 'EFFECT_EXPIRED'; targetId: string; effectId: string }
  | { type: 'COMBATANT_DEFEATED'; targetId: string }
  | { type: 'TURN_ENDED'; actorId: string; round: number }
  | { type: 'COMBAT_ENDED'; outcome: CombatOutcome };

export interface CombatDisplayState {
  round: number;
  activeCombatantId: string | null;
  initiativeOrder: string[];
  combatants: Record<string, CombatantResponse>;
}

export interface CombatState extends CombatDisplayState {
  phase: 'AWAITING_ACTION' | 'FINISHED';
  turnIndex: number;
  outcome: CombatOutcome | null;
}

export interface CombatResponse {
  combatId: string;
  adventureRunId: string;
  adventureId: string;
  adventureName: string;
  adventureType: AdventureType;
  encounterIndex: number;
  totalEncounters: number;
  runPhase: RunPhase;
  isLastCombat: boolean;
  version: number;
  status: 'ACTIVE' | CombatOutcome | 'ABANDONED';
  encounter: { id: string; name: string };
  state: CombatState;
  availableActions: AvailableAction[];
  events: CombatEvent[];
}

export type PlaybackSpeed = 1 | 2 | 'instant';

export interface PlaybackCue {
  actorId?: string;
  targetIds: string[];
  kind:
    | 'attack'
    | 'damage'
    | 'heal'
    | 'effect'
    | 'miss'
    | 'critical'
    | 'save'
    | 'defeat'
    | 'initiative';
  label?: string;
}

export interface CombatLogEntry {
  id: number;
  message: string;
  segments?: readonly { text: string; emphasis?: 'name' | 'ability' | 'amount' | 'outcome' }[];
  detail?: string;
  kind:
    | 'initiative'
    | 'round'
    | 'turn'
    | 'action'
    | 'hit'
    | 'critical'
    | 'miss'
    | 'save'
    | 'damage'
    | 'heal'
    | 'effect'
    | 'expired'
    | 'defeat'
    | 'turn-end'
    | 'result'
    | 'info';
}
