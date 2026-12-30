import {
  calculateLevelUp,
  getLevelProgress,
  ProgressionError,
  type ProgressionInput,
} from '@rpg/engine';
import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { checkClassicOrdinal, classicParty } from '../party/party.query.js';
import {
  lockCharacters,
  planProgression,
  progressionFields,
  verifyProgression,
  type PartyOwner,
} from './characters.js';

async function databaseName(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<{ database: string }[]>`SELECT current_database() AS database`;
  return row.database;
}

function inspectCharacter(
  character: ProgressionInput & { id: string; partyId: string; protagonistOrdinal: number | null },
) {
  const { id, partyId, level, experience, maxHp } = character;
  const details = { id, partyId, level, experience, maxHp };
  let targetLevel: number | null = null;
  try {
    checkClassicOrdinal(character.protagonistOrdinal);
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

export function checkProgression(client: PrismaClient, owner?: PartyOwner) {
  return client.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const database = await databaseName(tx);
      const rows = await tx.character.findMany({
        where: owner
          ? { partyId: owner.partyId, party: classicParty(owner.userId) }
          : { party: { campaignRunId: null } },
        orderBy: [{ partyId: 'asc' }, { id: 'asc' }],
        select: {
          ...progressionFields,
          partyId: true,
          party: { select: { userId: true } },
          protagonistOrdinal: true,
        },
      });
      // Conserva el propietario del diagnóstico sin añadirlo a la salida del CLI.
      const owners = new Map(rows.map(({ partyId, party }) => [partyId, party.userId]));
      return { database, characters: rows.map(inspectCharacter), owners };
    },
    { isolationLevel: 'RepeatableRead' },
  );
}

export function reconcileParty(client: PrismaClient, owner: PartyOwner, expectedDatabase: string) {
  return client.$transaction(
    async (tx) => {
      if (!expectedDatabase || (await databaseName(tx)) !== expectedDatabase)
        throw new Error('DATABASE_CONFIRMATION_REQUIRED');
      const { partyId, userId } = owner;
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM parties WHERE id = ${partyId}::uuid AND user_id = ${userId}::uuid
          AND campaign_run_id IS NULL FOR UPDATE
      `;
      if (!locked) throw new ProgressionError('PROGRESSION_STATE_INCONSISTENT');
      const characters = await lockCharacters(tx, owner);
      const plans = characters.map((character) => planProgression(character, 0));
      const updatedIds: string[] = [];
      const skippedIds: string[] = [];
      for (const { id, improvement } of plans) {
        if (!improvement) {
          skippedIds.push(id);
          continue;
        }
        const result = await tx.character.updateMany({
          where: { id, partyId, party: classicParty(owner.userId), protagonistOrdinal: null },
          data: improvement,
        });
        if (result.count !== 1) throw new ProgressionError('PROGRESSION_STATE_INCONSISTENT');
        updatedIds.push(id);
      }
      await verifyProgression(tx, owner, plans);
      return { updated: updatedIds.length, skipped: skippedIds.length, updatedIds, skippedIds };
    },
    { isolationLevel: 'ReadCommitted' },
  );
}
