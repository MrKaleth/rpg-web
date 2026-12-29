import type { CombatEvent } from '../combat/combat-event.js';
import { rollD20, type DiceRoller } from '../dice/dice.js';
import type { AbilityDefinition, Attribute } from '../schemas/ability.js';
import type { Combatant } from '../schemas/combat-state.js';
import {
  attackBonus,
  attributeModifier,
  effectiveArmorClass,
  saveDifficulty,
  savingThrowBonus,
} from './attributes.js';

export function resolveTarget(
  actor: Combatant,
  target: Combatant,
  ability: AbilityDefinition,
  dice: DiceRoller,
  events: CombatEvent[],
): 'APPLY' | 'MISS' | 'CRITICAL' | 'SAVED' {
  const { resolution } = ability;
  if (resolution.type === 'AUTOMATIC') return 'APPLY';

  const roll = rollD20(dice);
  const info = { actorId: actor.id, targetId: target.id, abilityId: ability.id, roll };
  if (resolution.type === 'ATTACK') {
    const modifier = attackBonus(actor, resolution.attribute);
    const total = roll + modifier;
    const armorClass = effectiveArmorClass(target);
    const critical = roll === 20;
    const hit = critical || (roll !== 1 && total >= armorClass);
    events.push({ type: 'ATTACK_ROLLED', ...info, modifier, total, armorClass, hit, critical });
    if (critical) return 'CRITICAL';
    return hit ? 'APPLY' : 'MISS';
  }

  const attribute = resolution.saveAttribute;
  const dc = saveDifficulty(actor, resolution.casterAttribute);
  const modifier = savingThrowBonus(target, attribute);
  const total = roll + modifier;
  const success = total >= dc;
  events.push({ type: 'SAVING_THROW_ROLLED', ...info, attribute, dc, modifier, total, success });
  return success ? 'SAVED' : 'APPLY';
}

export function rollTotal(rolls: number[], actor: Combatant, modifierFrom: Attribute | null) {
  const modifier = modifierFrom ? attributeModifier(actor.attributes[modifierFrom]) : 0;
  const total = rolls.reduce((sum, roll) => sum + roll, modifier);
  return { modifier, total: Math.max(0, total) };
}
