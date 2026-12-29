import {
  calculateLevelUp,
  getLevelProgress,
  ProgressionError,
  type ProgressionInput,
} from '@rpg/engine';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import {
  lockCharacters,
  planProgression,
  progressionFields,
  verifyProgression,
} from './characters.js';

async function databaseName(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<{ database: string }[]>`SELECT current_database() AS database`;
  return row.database;
}

function inspectCharacter(character: ProgressionInput & { id: string; partyId: string }) {
  const { id, partyId, level, experience, maxHp } = character;
  const details = { id, partyId, level, experience, maxHp };
  let targetLevel: number | null = null;
  try {
    targetLevel = getLevelProgress(experience).targetLevel;
    const { changed, deltaMaxHp } = calculateLevelUp(character);
    return { ...details, status: changed ? 'PENDING' : 'OK', targetLevel, deltaMaxHp } as const;
  } catch (error) {
    if (!(error instanceof ProgressionError)) throw error;
    return {
      ...details,
      status: 'INCONSISTENT',
      targetLevel,
      deltaMaxHp: null,
      code: error.code,
    } as const;
  }
}

export function checkProgression(client: PrismaClient, partyId?: string) {
  return client.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const database = await databaseName(tx);
      const rows = await tx.character.findMany({
        where: partyId ? { partyId } : {},
        orderBy: [{ partyId: 'asc' }, { id: 'asc' }],
        select: { ...progressionFields, partyId: true },
      });
      return { database, characters: rows.map(inspectCharacter) };
    },
    { isolationLevel: 'RepeatableRead' },
  );
}

export function reconcileParty(client: PrismaClient, partyId: string, expectedDatabase: string) {
  return client.$transaction(
    async (tx) => {
      if (!expectedDatabase || (await databaseName(tx)) !== expectedDatabase)
        throw new Error('DATABASE_CONFIRMATION_REQUIRED');
      const party = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM parties WHERE id = ${partyId}::uuid FOR UPDATE`;
      if (party.length !== 1) throw new ProgressionError('PROGRESSION_STATE_INCONSISTENT');
      const characters = await lockCharacters(tx, partyId);
      const plans = characters.map((character) => planProgression(character, 0));
      const updatedIds: string[] = [];
      const skippedIds: string[] = [];
      for (const { id, improvement } of plans) {
        if (!improvement) {
          skippedIds.push(id);
          continue;
        }
        const result = await tx.character.updateMany({ where: { id, partyId }, data: improvement });
        if (result.count !== 1) throw new ProgressionError('PROGRESSION_STATE_INCONSISTENT');
        updatedIds.push(id);
      }
      await verifyProgression(tx, partyId, plans);
      return { updated: updatedIds.length, skipped: skippedIds.length, updatedIds, skippedIds };
    },
    { isolationLevel: 'ReadCommitted' },
  );
}
