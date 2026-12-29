import { z } from 'zod';
import { modifierId } from '../effects/modifiers.js';
import { getClassResources, ProgressionError } from '../progression/progression.js';
import { proficiencyBonus } from '../rules/attributes.js';
import { adjustment, attributeSchema, identifier, statSchema } from './ability.js';

export type CombatantId = string;
export type CharacterId = string;

const resourceSchema = z
  .strictObject({
    current: z.int().nonnegative(),
    max: z.int().nonnegative(),
  })
  .refine(({ current, max }) => current <= max, 'Resource exceeds maximum');

const activeEffectSchema = z.strictObject({
  id: identifier,
  abilityId: identifier,
  sourceId: identifier,
  stat: statSchema,
  value: adjustment,
  remainingTurns: z.int().positive(),
  skipNextEnd: z.boolean(),
});
export type ActiveEffect = z.infer<typeof activeEffectSchema>;

const actionEconomySchema = z.strictObject({ actions: z.int().min(0).max(1) });
export type ActionEconomy = z.infer<typeof actionEconomySchema>;

function unique(values: string[]): boolean {
  return new Set(values).size === values.length;
}

// Zod omite la clave __proto__ al copiar diccionarios. Rechazarla antes de la copia.
function dictionary<T extends z.ZodType>(valueSchema: T) {
  return z.preprocess(
    (value) =>
      value && typeof value === 'object' && Object.hasOwn(value, '__proto__') ? null : value,
    z.record(identifier, valueSchema),
  );
}

export const combatantInputSchema = z
  .strictObject({
    id: identifier,
    source: z.discriminatedUnion('type', [
      z.strictObject({
        type: z.literal('CHARACTER'),
        characterId: identifier,
        classId: identifier,
      }),
      z.strictObject({ type: z.literal('ENEMY'), enemyId: identifier }),
    ]),
    side: z.enum(['PLAYER', 'ENEMY']),
    name: z.string().regex(/\S/),
    level: z.int().min(1).max(20),
    attributes: z.record(attributeSchema, z.int().positive().max(32767)),
    currentHp: z.int().nonnegative(),
    maxHp: z.int().positive(),
    armorClass: z.int().positive().max(32767),
    savingThrowProficiencies: z.array(attributeSchema).refine(unique),
    abilities: z.array(identifier).refine(unique),
    resources: dictionary(resourceSchema),
  })
  .refine(({ currentHp, maxHp }) => currentHp <= maxHp, 'HP exceed maximum')
  .refine(
    ({ side, source }) => (side === 'PLAYER') === (source.type === 'CHARACTER'),
    'Source and side disagree',
  );
export type CombatantInput = z.infer<typeof combatantInputSchema>;

export function validCharacterProfile(actor: CombatantInput): boolean {
  if (actor.source.type === 'ENEMY') return true;
  try {
    const limits = getClassResources(actor.source.classId, actor.level);
    return (
      actor.maxHp <= 32_767 &&
      Object.keys(actor.resources).length === Object.keys(limits).length &&
      Object.entries(limits).every(([id, max]) => actor.resources[id]?.max === max)
    );
  } catch (error) {
    if (error instanceof ProgressionError) return false;
    throw error;
  }
}

const combatantSchema = combatantInputSchema
  .safeExtend({
    initiative: z.int(),
    proficiencyBonus: z.int(),
    effects: z.array(activeEffectSchema),
    actionEconomy: actionEconomySchema,
  })
  .refine(
    (actor) => actor.proficiencyBonus === proficiencyBonus(actor.level),
    'Invalid proficiency',
  );
export type Combatant = z.infer<typeof combatantSchema>;

const stateShape = z.strictObject({
  schemaVersion: z.literal(1),
  round: z.int().positive(),
  phase: z.enum(['TURN_START', 'AWAITING_ACTION', 'RESOLVING_ACTION', 'TURN_END', 'FINISHED']),
  initiativeOrder: z.array(identifier).min(2).refine(unique),
  turnIndex: z.int().nonnegative(),
  combatants: dictionary(combatantSchema),
  outcome: z.enum(['VICTORY', 'DEFEAT']).nullable(),
});

export type CombatState = z.infer<typeof stateShape>;
export type CombatPhase = CombatState['phase'];
export type CombatOutcome = NonNullable<CombatState['outcome']>;

function consistentEffects(state: CombatState): boolean {
  const ids = new Set<string>();
  for (const actor of Object.values(state.combatants)) {
    for (const effect of actor.effects) {
      if (ids.has(effect.id) || effect.id !== modifierId(actor.id, effect.abilityId, effect.stat))
        return false;
      if (
        !Object.hasOwn(state.combatants, effect.sourceId) ||
        !state.combatants[effect.sourceId].abilities.includes(effect.abilityId)
      )
        return false;
      if (
        effect.skipNextEnd &&
        (actor.id !== effect.sourceId ||
          actor.id !== state.initiativeOrder[state.turnIndex] ||
          state.phase !== 'TURN_END')
      )
        return false;
      ids.add(effect.id);
    }
  }
  return true;
}

export const combatStateSchema = stateShape
  .refine(
    ({ combatants, initiativeOrder, turnIndex }) =>
      turnIndex < initiativeOrder.length &&
      initiativeOrder.length === Object.keys(combatants).length &&
      initiativeOrder.every((id) => Object.hasOwn(combatants, id) && combatants[id].id === id),
    'Inconsistent initiative order',
  )
  .refine(consistentEffects, 'Inconsistent active effects')
  .refine(({ combatants, phase, initiativeOrder, turnIndex }) => {
    const active = combatants[initiativeOrder[turnIndex]];
    if (phase === 'AWAITING_ACTION' && (active?.side !== 'PLAYER' || !active.currentHp))
      return false;
    if (
      phase === 'RESOLVING_ACTION' &&
      (active?.side !== 'ENEMY' || !active.currentHp || !active.actionEconomy.actions)
    )
      return false;
    const acting = phase === 'AWAITING_ACTION' || phase === 'RESOLVING_ACTION';
    return Object.values(combatants).every(
      (actor) => actor.actionEconomy.actions === 0 || (acting && actor === active),
    );
  }, 'Inconsistent action economy')
  .refine(({ combatants, phase, outcome }) => {
    const all = Object.values(combatants);
    if (!all.some((c) => c.side === 'PLAYER') || !all.some((c) => c.side === 'ENEMY')) return false;
    const living = all.filter((c) => c.currentHp > 0);
    const players = living.some((c) => c.side === 'PLAYER');
    const enemies = living.some((c) => c.side === 'ENEMY');
    if (phase !== 'FINISHED') return players && enemies && outcome === null;
    return (
      all.every((c) => c.effects.length === 0) &&
      players !== enemies &&
      outcome === (players ? 'VICTORY' : 'DEFEAT')
    );
  }, 'Inconsistent sides or outcome');

export const combatSnapshotSchema = combatStateSchema
  .safeExtend({
    phase: z.enum(['AWAITING_ACTION', 'FINISHED']),
  })
  .refine(
    ({ combatants, initiativeOrder, turnIndex, phase }) =>
      phase === 'FINISHED' || combatants[initiativeOrder[turnIndex]]?.actionEconomy?.actions === 1,
    'Invalid decision point',
  )
  .refine(
    ({ combatants }) => Object.values(combatants).every(validCharacterProfile),
    'Invalid character profile',
  );
export type CombatSnapshot = z.infer<typeof combatSnapshotSchema>;
