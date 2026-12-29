import { z } from 'zod';
import type { RewardDefinition } from '../content/content.service.js';

// El slot activo es un SMALLINT no negativo y único dentro del grupo.
const maxParticipants = 32_768;
const amount = z.int32().nonnegative();
const grantSchema = z
  .strictObject({
    characterId: z.uuid().toLowerCase(),
    characterName: z
      .string()
      .refine(
        (name) => name.trim().length > 0 && !name.includes('\0') && Array.from(name).length <= 50,
      ),
    xp: amount,
  })
  .readonly();

export const experienceGrantsSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    entries: z
      .array(grantSchema)
      .min(1)
      .max(maxParticipants)
      .refine(
        (entries) => new Set(entries.map(({ characterId }) => characterId)).size === entries.length,
      )
      .readonly(),
  })
  .readonly();

export const rewardPlanSchema = z
  .strictObject({
    gold: amount,
    experienceGrants: experienceGrantsSchema,
  })
  .readonly();

export type RewardPlan = z.infer<typeof rewardPlanSchema>;

interface Participant {
  readonly name: string;
  readonly source: { readonly characterId: string };
}

// Los participantes ya están ordenados según el primer encuentro. La vida y la
// iniciativa del último turno no intervienen en el reparto.
export function prepareReward(
  rewards: RewardDefinition,
  participants: readonly Participant[],
): RewardPlan {
  const result = rewardPlanSchema.safeParse({
    gold: rewards.gold,
    experienceGrants: {
      schemaVersion: 1,
      entries: participants.map(({ source, name }) => ({
        characterId: source.characterId,
        characterName: name,
        xp: rewards.xpPerCharacter,
      })),
    },
  });
  if (!result.success || (rewards.gold === 0 && rewards.xpPerCharacter === 0)) {
    throw new Error('Invalid reward plan');
  }
  return result.data;
}
