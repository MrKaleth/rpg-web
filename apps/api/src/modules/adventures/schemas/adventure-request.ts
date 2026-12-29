import { z } from 'zod';

export const runIdSchema = z.uuid().toLowerCase();
export const startRunSchema = z.strictObject({
  adventureId: z
    .string()
    .max(100)
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/),
});
export const decisionSchema = z.strictObject({
  expectedLastCombatId: z.uuid().toLowerCase(),
  expectedCombatVersion: z.int().min(0).max(2_147_483_646),
});
export type RunDecision = z.infer<typeof decisionSchema>;
