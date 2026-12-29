import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { isRunConflict } from './run-errors.js';
import {
  finishRun,
  insertEncounter,
  lockRun,
  readRun,
  savedRun,
  updateCombat,
  writeRun,
  type CombatWrite,
  type RunRecord,
} from './run-persistence.js';

export type { RunRecord } from './run-persistence.js';

interface CurrentRun {
  userId: string;
  adventureRunId: string;
  expectedLastCombatId: string;
  expectedCombatVersion: number;
  encounterIndex: number;
}

interface Continuation extends CurrentRun, CombatWrite {
  encounterId: string;
}

interface Abandonment extends CurrentRun {
  status: 'ACTIVE' | 'VICTORY';
}

const conflict = 'ADVENTURE_STATE_CONFLICT';

@Injectable()
export class AdventureRunRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  findRun(userId: string, runId?: string): Promise<RunRecord | null> {
    return readRun(
      this.prisma.client,
      userId,
      runId === undefined ? { status: 'ACTIVE' } : { id: runId },
    );
  }

  async continue(input: Continuation): Promise<RunRecord> {
    try {
      return await writeRun(this.prisma.client, async (tx) => {
        const startedAt = await lockRun(
          tx,
          input,
          {
            id: input.expectedLastCombatId,
            version: input.expectedCombatVersion,
            encounterIndex: input.encounterIndex - 1,
            status: 'VICTORY',
          },
          conflict,
        );
        return insertEncounter(tx, input, startedAt);
      });
    } catch (error) {
      if (isRunConflict(error, 'Combat')) throw new ConflictException({ code: conflict });
      throw error;
    }
  }

  abandon(input: Abandonment): Promise<RunRecord> {
    return writeRun(this.prisma.client, async (tx) => {
      const expected = {
        id: input.expectedLastCombatId,
        version: input.expectedCombatVersion,
        encounterIndex: input.encounterIndex,
        status: input.status,
      };
      const startedAt = await lockRun(tx, input, expected, conflict);
      if (input.status === 'ACTIVE') {
        await updateCombat(tx, input, expected, { status: 'ABANDONED' }, conflict);
      }
      await finishRun(tx, input, 'ABANDONED', startedAt, conflict);
      return savedRun(tx, input);
    });
  }
}
