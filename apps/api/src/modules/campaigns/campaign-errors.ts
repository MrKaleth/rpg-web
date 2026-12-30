import { InternalServerErrorException } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';

export function inconsistentCampaign(): never {
  throw new InternalServerErrorException({ code: 'CAMPAIGN_STATE_INCONSISTENT' });
}

const index = 'campaign_runs_user_creation_key_key';
const adapterViolation = z.object({
  modelName: z.literal('CampaignRun'),
  driverAdapterError: z.object({
    cause: z.object({
      kind: z.literal('UniqueConstraintViolation'),
      originalCode: z.literal('23505'),
      constraint: z.object({ index: z.literal(index) }),
    }),
  }),
});
const sqlViolation = z.object({ code: z.literal('23505'), constraint: z.literal(index) });

export function isCreationConflict(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    return error.code === 'P2002' && adapterViolation.safeParse(error.meta).success;
  }
  return sqlViolation.safeParse(error).success;
}
