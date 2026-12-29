import { z } from 'zod';

const identifier = z
  .string()
  .max(100)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);

export const combatIdSchema = z.uuid().toLowerCase();
export const createCombatSchema = z.strictObject({}).optional();

export const actionRequestSchema = z.strictObject({
  // La escritura incrementará la versión en un INTEGER de PostgreSQL.
  expectedVersion: z.int().min(0).max(2_147_483_646),
  action: z.discriminatedUnion('type', [
    z.strictObject({
      type: z.literal('USE_ABILITY'),
      abilityId: identifier,
      targetIds: z.array(identifier).max(32),
    }),
    z.strictObject({ type: z.literal('END_TURN') }),
  ]),
});

export type ActionRequest = z.infer<typeof actionRequestSchema>;
