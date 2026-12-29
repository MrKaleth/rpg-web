import type { Attribute } from '../schemas/ability.js';
import type { ActiveEffect, Combatant } from '../schemas/combat-state.js';

export function attributeModifier(score: number): number {
  return Math.floor((score - 10) / 2);
}

export function proficiencyBonus(level: number): number {
  return 2 + Math.floor((level - 1) / 4);
}

function adjustment(actor: Combatant, stat: ActiveEffect['stat']): number {
  return actor.effects.reduce((sum, effect) => sum + (effect.stat === stat ? effect.value : 0), 0);
}

export function effectiveArmorClass(target: Combatant): number {
  return target.armorClass + adjustment(target, 'ARMOR_CLASS');
}

export function attackBonus(actor: Combatant, attribute: Attribute): number {
  return (
    attributeModifier(actor.attributes[attribute]) +
    actor.proficiencyBonus +
    adjustment(actor, 'ATTACK_BONUS')
  );
}

export function saveDifficulty(actor: Combatant, attribute: Attribute): number {
  return 8 + actor.proficiencyBonus + attributeModifier(actor.attributes[attribute]);
}

export function savingThrowBonus(target: Combatant, attribute: Attribute): number {
  const proficiency = target.savingThrowProficiencies.includes(attribute)
    ? target.proficiencyBonus
    : 0;
  return (
    attributeModifier(target.attributes[attribute]) +
    proficiency +
    adjustment(target, 'SAVING_THROW_BONUS')
  );
}
