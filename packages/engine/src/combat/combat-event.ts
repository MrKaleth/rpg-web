import type { AbilityId, Attribute, DamageType, EffectId, ResourceId } from '../schemas/ability.js';
import type { ActiveEffect, CombatantId, CombatOutcome } from '../schemas/combat-state.js';

interface AbilityUse {
  actorId: CombatantId;
  abilityId: AbilityId;
}

interface Targeted extends AbilityUse {
  targetId: CombatantId;
}

interface Roll {
  roll: number;
  modifier: number;
  total: number;
}

interface HpChange extends Targeted {
  rolls: number[];
  modifier: number;
  amount: number;
  remainingHp: number;
}

export type CombatEvent =
  | ({ type: 'INITIATIVE_ROLLED'; actorId: CombatantId } & Roll)
  | { type: 'ROUND_STARTED'; round: number }
  | { type: 'TURN_STARTED'; actorId: CombatantId; round: number }
  | ({ type: 'ABILITY_USED'; targetIds: CombatantId[] } & AbilityUse)
  | ({
      type: 'RESOURCE_SPENT';
      resourceId: ResourceId;
      amount: number;
      remaining: number;
    } & AbilityUse)
  | ({ type: 'ATTACK_ROLLED'; armorClass: number; hit: boolean; critical: boolean } & Roll &
      Targeted)
  | ({ type: 'SAVING_THROW_ROLLED'; attribute: Attribute; dc: number; success: boolean } & Roll &
      Targeted)
  | ({ type: 'DAMAGE_DEALT'; damageType: DamageType; halved: boolean } & HpChange)
  | ({ type: 'HEALING_APPLIED' } & HpChange)
  | ({ type: 'EFFECT_APPLIED'; effect: ActiveEffect } & Targeted)
  | { type: 'EFFECT_EXPIRED'; targetId: CombatantId; effectId: EffectId }
  | { type: 'COMBATANT_DEFEATED'; targetId: CombatantId }
  | { type: 'TURN_ENDED'; actorId: CombatantId; round: number }
  | { type: 'COMBAT_ENDED'; outcome: CombatOutcome };
