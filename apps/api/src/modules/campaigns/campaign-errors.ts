import { InternalServerErrorException } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';

export function inconsistentCampaign(): never {
  throw new InternalServerErrorException({ code: 'CAMPAIGN_STATE_INCONSISTENT' });
}

function uniqueConflict(model: string, index: string) {
  const adapterViolation = z.object({
    modelName: z.literal(model),
    driverAdapterError: z.object({
      cause: z.object({
        kind: z.literal('UniqueConstraintViolation'),
        originalCode: z.literal('23505'),
        constraint: z.object({ index: z.literal(index) }),
      }),
    }),
  });
  const sqlViolation = z.object({ code: z.literal('23505'), constraint: z.literal(index) });

  return (error: unknown): boolean => {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      return error.code === 'P2002' && adapterViolation.safeParse(error.meta).success;
    }
    return sqlViolation.safeParse(error).success;
  };
}
export const isCreationConflict = uniqueConflict(
  'CampaignRun',
  'campaign_runs_user_creation_key_key',
);
export const isDecisionConflict = uniqueConflict(
  'CampaignDecision',
  'campaign_decisions_user_request_key_key',
);
