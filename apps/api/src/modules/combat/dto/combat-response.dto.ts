import type {
  AbilityDefinition,
  ActiveEffect,
  Combatant,
  CombatEvent,
  CombatOutcome,
  CombatSnapshot,
} from '@rpg/engine';
import type { RunPhase } from '../../adventures/dto/adventure-response.dto.js';

export type EffectDto = Pick<
  ActiveEffect,
  'id' | 'abilityId' | 'sourceId' | 'stat' | 'value' | 'remainingTurns'
>;

export interface CombatantDto {
  id: string;
  source: { type: 'CHARACTER'; classId: string } | { type: 'ENEMY'; enemyId: string };
  side: Combatant['side'];
  name: string;
  level: number;
  initiative: number;
  currentHp: number;
  maxHp: number;
  effectiveArmorClass: number;
  resources: Combatant['resources'];
  effects: EffectDto[];
}

export type AvailableActionDto =
  | { type: 'END_TURN' }
  | {
      type: 'USE_ABILITY';
      abilityId: string;
      targetIds: string[];
      ability: Pick<
        AbilityDefinition,
        'name' | 'description' | 'category' | 'targeting' | 'actionCost' | 'resourceCost'
      >;
    };

type CombatEventDto =
  | Exclude<CombatEvent, { type: 'EFFECT_APPLIED' }>
  | {
      type: 'EFFECT_APPLIED';
      actorId: string;
      targetId: string;
      abilityId: string;
      effect: EffectDto;
    };

export interface AdventureContext {
  adventureId: string;
  adventureName: string;
  adventureType: 'TRAINING' | 'ADVENTURE';
  encounterIndex: number;
  totalEncounters: number;
  runPhase: RunPhase;
  isLastCombat: boolean;
}
export interface CombatResponseDto extends AdventureContext {
  combatId: string;
  adventureRunId: string;
  version: number;
  status: 'ACTIVE' | CombatOutcome | 'ABANDONED';
  encounter: { id: string; name: string };
  state: {
    round: number;
    phase: CombatSnapshot['phase'];
    turnIndex: number;
    activeCombatantId: string | null;
    initiativeOrder: string[];
    combatants: Record<string, CombatantDto>;
    outcome: CombatOutcome | null;
  };
  availableActions: AvailableActionDto[];
  events: CombatEventDto[];
}
