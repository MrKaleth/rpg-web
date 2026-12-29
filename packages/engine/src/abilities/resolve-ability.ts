import type { CombatAction, CombatContext } from '../combat/combat-action.js';
import type { CombatEvent } from '../combat/combat-event.js';
import { rollDice } from '../dice/dice.js';
import { applyModifier } from '../effects/modifiers.js';
import { resolveTarget, rollTotal } from '../rules/resolution.js';
import type { Combatant, CombatState } from '../schemas/combat-state.js';
import { spendCosts, validateUse } from './options.js';

export function resolveAbility(
  state: CombatState,
  actor: Combatant,
  action: Extract<CombatAction, { type: 'USE_ABILITY' }>,
  context: CombatContext,
  events: CombatEvent[],
): CombatState {
  const { ability, targetIds } = validateUse(state, actor, action, context);
  const { dice } = context;
  const { actorId, abilityId } = action;
  events.push({ type: 'ABILITY_USED', actorId, abilityId, targetIds });
  const combatants = { ...state.combatants, [actorId]: spendCosts(actor, ability, events) };
  const targets = targetIds.map((targetId) => ({
    targetId,
    result: resolveTarget(actor, combatants[targetId], ability, dice, events),
  }));

  for (const effect of ability.effects) {
    // Solo se tiran dados de daño si al menos un objetivo recibe el efecto.
    let damageRolls: number[] | undefined;
    let criticalRolls: number[] | undefined;
    for (const { targetId, result } of targets) {
      const target = combatants[targetId];
      if (result === 'MISS' || target.currentHp === 0) continue;
      const info = { actorId, targetId, abilityId };
      switch (effect.type) {
        case 'DAMAGE': {
          const halved = result === 'SAVED';
          if (halved && effect.onSave === 'NONE') continue;
          damageRolls ??= rollDice(dice, effect.dice);
          let rolls = damageRolls;
          if (result === 'CRITICAL') {
            criticalRolls ??= [...damageRolls, ...rollDice(dice, effect.dice)];
            rolls = criticalRolls;
          }
          const { modifier, total } = rollTotal(rolls, actor, effect.modifierFrom);
          const amount = Math.min(target.currentHp, halved ? Math.floor(total / 2) : total);
          const remainingHp = target.currentHp - amount;
          combatants[targetId] = { ...target, currentHp: remainingHp };
          events.push({
            type: 'DAMAGE_DEALT',
            ...info,
            damageType: effect.damageType,
            rolls,
            modifier,
            halved,
            amount,
            remainingHp,
          });
          if (remainingHp === 0) events.push({ type: 'COMBATANT_DEFEATED', targetId });
          break;
        }
        case 'HEAL': {
          const rolls = rollDice(dice, effect.dice);
          const { modifier, total } = rollTotal(rolls, actor, effect.modifierFrom);
          const amount = Math.min(target.maxHp - target.currentHp, total);
          const remainingHp = target.currentHp + amount;
          combatants[targetId] = { ...target, currentHp: remainingHp };
          events.push({ type: 'HEALING_APPLIED', ...info, rolls, modifier, amount, remainingHp });
          break;
        }
        case 'STAT_MODIFIER':
          if (result !== 'SAVED' || effect.value > 0) {
            combatants[targetId] = applyModifier(target, abilityId, actorId, effect, events);
          }
          break;
      }
    }
  }
  return { ...state, combatants };
}
