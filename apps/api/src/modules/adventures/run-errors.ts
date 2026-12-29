import { ServiceUnavailableException } from '@nestjs/common';
import { z } from 'zod';
import { Prisma } from '../../generated/prisma/client.js';
import { inconsistentReward } from '../rewards/reward.service.js';

const constraints: Record<'AdventureRun' | 'Combat' | 'AdventureReward', readonly string[]> = {
  AdventureReward: ['adventure_rewards_pkey'],
  AdventureRun: ['adventure_runs_one_active_per_party'],
  Combat: ['combats_one_active_per_adventure', 'combats_adventure_run_id_encounter_index_key'],
};

const uniqueViolation = z.object({
  modelName: z.string(),
  driverAdapterError: z.object({
    cause: z.object({
      kind: z.literal('UniqueConstraintViolation'),
      originalCode: z.literal('23505'),
      constraint: z.object({ index: z.string() }),
    }),
  }),
});

const postgresViolation = z.object({ code: z.literal('23505'), constraint: z.string() });

// El contexto de inserción y el nombre del índice deben coincidir.
export function isRunConflict(error: unknown, model: keyof typeof constraints): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code !== 'P2002') return false;
    const parsed = uniqueViolation.safeParse(error.meta);
    return (
      parsed.success &&
      parsed.data.modelName === model &&
      constraints[model].includes(parsed.data.driverAdapterError.cause.constraint.index)
    );
  }
  const parsed = postgresViolation.safeParse(error);
  return parsed.success && constraints[model].includes(parsed.data.constraint);
}

const transactionState = z.enum(['40001', '40P01']);
const aborted = z.object({ code: transactionState });
const adapterAborted = z.object({ cause: z.object({ originalCode: transactionState }) });
const prismaAborted = z.union([aborted, z.object({ driverAdapterError: adapterAborted })]);

// Un bloqueo mutuo o una serialización fallida invalidan la transacción completa.
export function rethrowTransactionError(error: unknown): never {
  if (isRunConflict(error, 'AdventureReward'))
    inconsistentReward('Unexpected duplicate reward receipt');
  const temporary =
    error instanceof Prisma.PrismaClientKnownRequestError
      ? error.code === 'P2034' || prismaAborted.safeParse(error.meta).success
      : aborted.safeParse(error).success || adapterAborted.safeParse(error).success;
  if (temporary) {
    throw new ServiceUnavailableException({ code: 'DATABASE_UNAVAILABLE' }, { cause: error });
  }
  throw error;
}
