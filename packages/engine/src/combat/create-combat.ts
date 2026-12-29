import { z } from 'zod';
import { rollD20 } from '../dice/dice.js';
import { levelCap } from '../progression/progression.js';
import { attributeModifier, proficiencyBonus } from '../rules/attributes.js';
import {
  combatantInputSchema,
  validCharacterProfile,
  type Combatant,
  type CombatantInput,
} from '../schemas/combat-state.js';
import type { CombatContext } from './combat-action.js';
import { CombatError, transition, type CombatResult } from './combat-result.js';
import { validateAbilities } from './validation.js';

const participantsSchema = z
  .array(combatantInputSchema)
  // Las reglas genéricas admiten niveles 1–20. Solo hay perfiles jugables hasta el límite actual.
  .refine((participants) =>
    participants.every((actor) => actor.level > levelCap || validCharacterProfile(actor)),
  )
  .refine(
    (participants) =>
      new Set(participants.map((actor) => actor.id)).size === participants.length &&
      participants.some((actor) => actor.side === 'PLAYER' && actor.currentHp > 0) &&
      participants.some((actor) => actor.side === 'ENEMY' && actor.currentHp > 0),
  );

function compareInitiative(a: Combatant, b: Combatant): number {
  return (
    b.initiative - a.initiative ||
    b.attributes.dexterity - a.attributes.dexterity ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

export function createCombat(
  participants: readonly CombatantInput[],
  context: CombatContext,
): CombatResult {
  return transition((events) => {
    const parsed = participantsSchema.safeParse(participants);
    if (!parsed.success) throw new CombatError('INVALID_COMBAT_STATE');
    validateAbilities(parsed.data, context);

    const actors = parsed.data.map((actor): Combatant => {
      const roll = rollD20(context.dice);
      const modifier = attributeModifier(actor.attributes.dexterity);
      const initiative = roll + modifier;
      events.push({
        type: 'INITIATIVE_ROLLED',
        actorId: actor.id,
        roll,
        modifier,
        total: initiative,
      });
      return {
        ...actor,
        initiative,
        proficiencyBonus: proficiencyBonus(actor.level),
        effects: [],
        actionEconomy: { actions: 0 },
      };
    });
    actors.sort(compareInitiative);
    events.push({ type: 'ROUND_STARTED', round: 1 });
    return {
      schemaVersion: 1,
      round: 1,
      phase: 'TURN_START',
      initiativeOrder: actors.map((actor) => actor.id),
      turnIndex: 0,
      combatants: Object.fromEntries(actors.map((actor) => [actor.id, actor])),
      outcome: null,
    };
  });
}
