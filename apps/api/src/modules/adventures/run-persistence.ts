import { ConflictException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import type { CombatSnapshot } from '@rpg/engine';
import type {
  AdventureRunStatus,
  CombatStatus,
  Prisma,
  PrismaClient,
} from '../../generated/prisma/client.js';
import { rethrowTransactionError } from './run-errors.js';

export const runSelect = {
  id: true,
  adventureId: true,
  contentVersion: true,
  status: true,
  startedAt: true,
  finishedAt: true,
  party: { select: { characters: { select: { id: true } } } },
  combats: {
    orderBy: { encounterIndex: 'asc' },
    select: {
      id: true,
      encounterIndex: true,
      encounterId: true,
      status: true,
      version: true,
      snapshot: true,
    },
  },
} satisfies Prisma.AdventureRunSelect;

export type RunRecord = Prisma.AdventureRunGetPayload<{ select: typeof runSelect }>;

export interface CombatWrite {
  userId: string;
  snapshot: CombatSnapshot;
  status: Exclude<CombatStatus, 'ABANDONED'>;
  runStatus: Exclude<AdventureRunStatus, 'ABANDONED'>;
}

interface OwnedRun {
  userId: string;
  adventureRunId: string;
}

type WriteConflict = 'ADVENTURE_STATE_CONFLICT' | 'COMBAT_VERSION_CONFLICT';

function owner({ userId, adventureRunId }: OwnedRun) {
  return { id: adventureRunId, party: { userId } };
}

// Prisma puede leer las relaciones con varias consultas. Todas deben ver la misma revisión.
export function readRun(
  client: PrismaClient,
  userId: string,
  filter: Prisma.AdventureRunWhereInput,
  requireParty = false,
): Promise<RunRecord | null> {
  return client
    .$transaction(
      async (tx) => {
        const run = await tx.adventureRun.findFirst({
          where: { ...filter, party: { userId } },
          select: runSelect,
        });
        if (!run && requireParty) {
          const party = await tx.party.findUnique({ where: { userId }, select: { id: true } });
          if (!party) throw new NotFoundException({ code: 'PARTY_NOT_FOUND' });
        }
        return run;
      },
      { isolationLevel: 'RepeatableRead' },
    )
    .catch(rethrowTransactionError);
}

export function writeRun<T>(
  client: PrismaClient,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return client
    .$transaction(write, { isolationLevel: 'ReadCommitted' })
    .catch(rethrowTransactionError);
}

export function savedRun(tx: Prisma.TransactionClient, run: OwnedRun): Promise<RunRecord> {
  return tx.adventureRun.findUniqueOrThrow({ where: owner(run), select: runSelect });
}

interface ExpectedCombat {
  id: string;
  encounterIndex: number;
  version: number;
  status: 'ACTIVE' | 'VICTORY';
}

export async function lockRun(
  tx: Prisma.TransactionClient,
  run: OwnedRun,
  expected: ExpectedCombat,
  code: WriteConflict,
) {
  // Siempre se bloquea primero el intento, incluso si solo cambiará el combate.
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT r.id FROM adventure_runs r
    JOIN parties p ON p.id = r.party_id
    WHERE r.id = ${run.adventureRunId}::uuid AND p.user_id = ${run.userId}::uuid
    FOR UPDATE OF r
  `;
  const missing =
    code === 'COMBAT_VERSION_CONFLICT' ? 'COMBAT_NOT_FOUND' : 'ADVENTURE_RUN_NOT_FOUND';
  if (!locked.length) throw new NotFoundException({ code: missing });

  // Nueva lectura tras la espera. En ReadCommitted incluye la revisión del escritor anterior.
  const current = await tx.adventureRun.findFirst({
    where: owner(run),
    select: {
      status: true,
      startedAt: true,
      finishedAt: true,
      combats: {
        orderBy: { encounterIndex: 'asc' },
        select: { id: true, encounterIndex: true, status: true, version: true },
      },
    },
  });
  if (!current) throw new NotFoundException({ code: missing });
  if (current.status !== 'ACTIVE') throw new ConflictException({ code });
  const last = current.combats.at(-1);
  if (
    !last ||
    current.finishedAt ||
    current.combats.some(
      (combat, index) =>
        combat.encounterIndex !== index || (combat !== last && combat.status !== 'VICTORY'),
    ) ||
    (last.status !== 'ACTIVE' && last.status !== 'VICTORY')
  ) {
    throw new InternalServerErrorException({ code: 'INVALID_COMBAT_SNAPSHOT' });
  }
  if (
    last.id !== expected.id ||
    last.status !== expected.status ||
    last.version !== expected.version ||
    last.encounterIndex !== expected.encounterIndex
  ) {
    throw new ConflictException({ code });
  }
  return current.startedAt;
}

function activeRun(run: OwnedRun) {
  return { ...owner(run), status: 'ACTIVE', finishedAt: null } as const;
}

export async function updateCombat(
  tx: Prisma.TransactionClient,
  run: OwnedRun,
  expected: ExpectedCombat,
  data: Pick<CombatWrite, 'status' | 'snapshot'> | { status: 'ABANDONED' },
  code: WriteConflict,
): Promise<void> {
  const combat = await tx.combat.updateMany({
    where: {
      id: expected.id,
      version: expected.version,
      encounterIndex: expected.encounterIndex,
      status: 'ACTIVE',
      adventureRunId: run.adventureRunId,
      adventureRun: activeRun(run),
    },
    data: { ...data, version: { increment: 1 } },
  });
  if (combat.count !== 1) throw new ConflictException({ code });
}

export async function finishRun(
  tx: Prisma.TransactionClient,
  run: OwnedRun,
  status: AdventureRunStatus,
  startedAt: Date,
  code: WriteConflict,
): Promise<void> {
  if (status === 'ACTIVE') return;
  const finishedAt = new Date(Math.max(Date.now(), startedAt.getTime()));
  const result = await tx.adventureRun.updateMany({
    where: activeRun(run),
    data: { status, finishedAt },
  });
  if (result.count !== 1) throw new ConflictException({ code });
}

export async function insertEncounter(
  tx: Prisma.TransactionClient,
  run: OwnedRun & CombatWrite & { encounterIndex: number; encounterId: string },
  startedAt: Date,
): Promise<RunRecord> {
  const { adventureRunId, encounterIndex, encounterId, status, snapshot } = run;
  await tx.combat.create({
    data: { adventureRunId, encounterIndex, encounterId, status, snapshot, version: 0 },
    select: { id: true },
  });
  await finishRun(tx, run, run.runStatus, startedAt, 'ADVENTURE_STATE_CONFLICT');
  return savedRun(tx, run);
}
