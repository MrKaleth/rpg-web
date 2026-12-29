import { describe, expect, it } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import { isRunConflict, rethrowTransactionError } from './run-errors.js';

function known(code: string, meta?: Record<string, unknown>) {
  return new Prisma.PrismaClientKnownRequestError('Internal database detail', {
    code,
    clientVersion: Prisma.prismaVersion.client,
    meta,
  });
}

function violation(modelName: string, index: string) {
  return known('P2002', {
    modelName,
    driverAdapterError: {
      cause: { kind: 'UniqueConstraintViolation', originalCode: '23505', constraint: { index } },
    },
  });
}

describe('adventure write errors', () => {
  it.each([
    ['AdventureRun', 'adventure_runs_one_active_per_party'],
    ['AdventureReward', 'adventure_rewards_pkey'],
    ['Combat', 'combats_one_active_per_adventure'],
    ['Combat', 'combats_adventure_run_id_encounter_index_key'],
  ] as const)('recognizes %s conflicts only for an expected insert into %s', (model, index) => {
    const other = model === 'AdventureRun' ? 'Combat' : 'AdventureRun';
    const native = Object.assign(new Error('duplicate key'), { code: '23505', constraint: index });
    for (const error of [violation(model, index), native]) {
      expect(isRunConflict(error, model)).toBe(true);
      expect(isRunConflict(error, other)).toBe(false);
    }
    expect(isRunConflict(violation(other, index), model)).toBe(false);
  });

  it('leaves unrelated uniqueness violations and incomplete metadata unclassified', () => {
    for (const error of [
      known('P2002', { modelName: 'AdventureRun' }),
      violation('AdventureRun', 'adventure_runs_pkey'),
      violation('Combat', 'combats_pkey'),
      { code: '23505', constraint: 'users_username_key' },
      { code: '23503', constraint: 'combats_one_active_per_adventure' },
    ]) {
      expect(isRunConflict(error, 'AdventureRun')).toBe(false);
      expect(isRunConflict(error, 'Combat')).toBe(false);
    }
  });

  it.each([
    known('P2034'),
    known('P2010', { code: '40P01' }),
    known('P2010', { driverAdapterError: { cause: { originalCode: '40001' } } }),
    { code: '40001' },
    { code: '40P01' },
  ])(
    'reports aborted transactions as temporary failures without exposing database details (%#)',
    (error) => {
      expect(() => rethrowTransactionError(error)).toThrow(
        expect.objectContaining({
          status: 503,
          response: { code: 'DATABASE_UNAVAILABLE' },
          cause: error,
        }),
      );
    },
  );

  it('preserves the original error for handling after rollback', () => {
    const error = violation('AdventureRun', 'adventure_runs_one_active_per_party');
    expect(() => rethrowTransactionError(error)).toThrow(error);
  });
});
