import type { CombatEvent } from '../combat/combat-event.js';
import type { EffectDefinition } from '../schemas/ability.js';
import type { ActiveEffect, Combatant } from '../schemas/combat-state.js';

export function modifierId(
  targetId: string,
  abilityId: string,
  stat: ActiveEffect['stat'],
): string {
  return JSON.stringify([targetId, abilityId, stat]);
}

export function applyModifier(
  target: Combatant,
  abilityId: string,
  sourceId: string,
  definition: Extract<EffectDefinition, { type: 'STAT_MODIFIER' }>,
  events: CombatEvent[],
): Combatant {
  const { stat, value, durationTurns } = definition;
  const effect: ActiveEffect = {
    id: modifierId(target.id, abilityId, stat),
    abilityId,
    sourceId,
    stat,
    value,
    remainingTurns: durationTurns,
    skipNextEnd: sourceId === target.id,
  };
  const others = target.effects.filter((item) => item.id !== effect.id);
  events.push({
    type: 'EFFECT_APPLIED',
    actorId: sourceId,
    targetId: target.id,
    abilityId,
    effect,
  });
  return { ...target, effects: [...others, effect] };
}

export function tickEffects(actor: Combatant, events: CombatEvent[]): Combatant {
  if (!actor.effects.length) return actor;
  const effects: ActiveEffect[] = [];
  for (const effect of actor.effects) {
    if (effect.skipNextEnd) {
      effects.push({ ...effect, skipNextEnd: false });
    } else if (effect.remainingTurns > 1) {
      effects.push({ ...effect, remainingTurns: effect.remainingTurns - 1 });
    } else {
      events.push({ type: 'EFFECT_EXPIRED', targetId: actor.id, effectId: effect.id });
    }
  }
  return { ...actor, effects };
}
