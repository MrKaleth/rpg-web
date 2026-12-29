import { z } from 'zod';
import { diceSchema } from '../dice/dice.js';

export const identifier = z
  .string()
  .regex(/\S/)
  .refine((id) => id !== '__proto__');
export type AbilityId = string;
export type ResourceId = string;
export type EffectId = string;

export const attributeSchema = z.enum([
  'strength',
  'dexterity',
  'constitution',
  'intelligence',
  'wisdom',
  'charisma',
]);
export type Attribute = z.infer<typeof attributeSchema>;

export const statSchema = z.enum(['ARMOR_CLASS', 'ATTACK_BONUS', 'SAVING_THROW_BONUS']);
export const adjustment = z
  .int()
  .min(-32767)
  .max(32767)
  .refine((value) => value !== 0);

const damageTypeSchema = z.enum(['SLASHING', 'PIERCING', 'BLUDGEONING', 'FIRE', 'ARCANE']);
export type DamageType = z.infer<typeof damageTypeSchema>;

const effectSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('DAMAGE'),
    dice: diceSchema,
    modifierFrom: attributeSchema.nullable(),
    damageType: damageTypeSchema,
    onSave: z.enum(['HALF', 'NONE']).optional(),
  }),
  z.strictObject({
    type: z.literal('HEAL'),
    dice: diceSchema,
    modifierFrom: attributeSchema.nullable(),
  }),
  z.strictObject({
    type: z.literal('STAT_MODIFIER'),
    stat: statSchema,
    value: adjustment,
    durationTurns: z.int().positive(),
  }),
]);
export type EffectDefinition = z.infer<typeof effectSchema>;

export const abilityDefinitionSchema = z
  .strictObject({
    id: identifier,
    name: z.string().regex(/\S/),
    description: z.string(),
    category: z.enum(['WEAPON', 'SPELL', 'CLASS_FEATURE']),
    actionCost: z.literal('ACTION'),
    resourceCost: z.strictObject({ resourceId: identifier, amount: z.int().positive() }).nullable(),
    targeting: z.enum(['SELF', 'SINGLE_ALLY', 'SINGLE_ENEMY', 'ALL_ALLIES', 'ALL_ENEMIES']),
    resolution: z.discriminatedUnion('type', [
      z.strictObject({ type: z.literal('AUTOMATIC') }),
      z.strictObject({ type: z.literal('ATTACK'), attribute: attributeSchema }),
      z.strictObject({
        type: z.literal('SAVING_THROW'),
        casterAttribute: attributeSchema,
        saveAttribute: attributeSchema,
      }),
    ]),
    effects: z.array(effectSchema).min(1),
  })
  .refine(
    ({ resolution, effects }) =>
      effects.every(
        (effect) =>
          effect.type !== 'DAMAGE' ||
          (effect.onSave !== undefined) === (resolution.type === 'SAVING_THROW'),
      ),
    'Damage requires onSave exactly when a saving throw is used',
  );
export type AbilityDefinition = z.infer<typeof abilityDefinitionSchema>;
