import { getLevelProgress } from '@rpg/engine';
import { z } from 'zod';
import { identifier, version } from './identifiers.js';

export const classIdSchema = z.enum(['fighter', 'cleric', 'wizard']);
export type ClassId = z.infer<typeof classIdSchema>;

const initial = getLevelProgress(0);
export const campaignSchema = z.strictObject({
  campaignId: identifier,
  title: z.string().regex(/\S/),
  description: z.string().regex(/\S/),
  contentVersion: version,
  rulesetVersion: z.literal('xp-v1'),
  progressionMode: z.literal('XP'),
  initialLevel: z.literal(initial.targetLevel),
  levelCap: z.literal(initial.levelCap),
  maxSuccessions: z.int32().nonnegative(),
  classes: z
    .array(classIdSchema)
    .min(1)
    .refine((ids) => new Set(ids).size === ids.length)
    .readonly(),
});

export type CampaignDefinition = Readonly<z.infer<typeof campaignSchema>>;

export const lastBell: CampaignDefinition = {
  campaignId: 'last-bell',
  title: 'La última campanada',
  description:
    'Cada noche, la campana de una torre vacía dobla por alguien que aún vive. Hoy ha sonado por ti.',
  contentVersion: '1.0.0',
  rulesetVersion: 'xp-v1',
  progressionMode: 'XP',
  initialLevel: 1,
  levelCap: 2,
  maxSuccessions: 1,
  classes: ['fighter', 'cleric', 'wizard'],
};
