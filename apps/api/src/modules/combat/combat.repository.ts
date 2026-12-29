import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { CombatSnapshot } from '@rpg/engine';
import { z } from 'zod';
import { PrismaService } from '../../database/prisma.service.js';
import {
  Prisma,
  type AdventureRunStatus,
  type CombatStatus,
} from '../../generated/prisma/client.js';

const combatSelect = {
  id: true,
  adventureRunId: true,
  status: true,
  encounterId: true,
  encounterIndex: true,
  version: true,
  snapshot: true,
  adventureRun: {
    select: { adventureId: true, contentVersion: true, status: true, finishedAt: true },
  },
} satisfies Prisma.CombatSelect;

export type CombatRecord = Prisma.CombatGetPayload<{ select: typeof combatSelect }>;

interface CombatWrite {
  userId: string;
  snapshot: CombatSnapshot;
  status: CombatStatus;
  runStatus: Exclude<AdventureRunStatus, 'ABANDONED'>;
}

interface NewCombat extends CombatWrite {
  partyId: string;
  adventureId: string;
  contentVersion: string;
  encounterId: string;
}

interface CombatUpdate extends CombatWrite {
  combatId: string;
  adventureRunId: string;
  expectedVersion: number;
}

// PrismaPg identifica el índice parcial por nombre en la causa de P2002.
const activeRunViolation = z.object({
  modelName: z.literal('AdventureRun'),
  driverAdapterError: z.object({
    cause: z.object({
      constraint: z.object({ index: z.literal('adventure_runs_one_active_per_party') }),
    }),
  }),
});

@Injectable()
export class CombatRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  getParty(userId: string) {
    return this.prisma.client.party.findUnique({
      where: { userId },
      select: {
        id: true,
        characters: {
          where: { partySlot: { not: null } },
          orderBy: { partySlot: 'asc' },
          select: {
            id: true,
            name: true,
            classId: true,
            partySlot: true,
            level: true,
            maxHp: true,
            strength: true,
            dexterity: true,
            constitution: true,
            intelligence: true,
            wisdom: true,
            charisma: true,
          },
        },
        adventureRuns: {
          where: { status: 'ACTIVE' },
          select: { combats: { where: { status: 'ACTIVE' }, select: { id: true } } },
        },
      },
    });
  }

  async find(userId: string, combatId?: string): Promise<CombatRecord | null> {
    // Prisma puede leer las relaciones con varias consultas. Todas deben ver la misma revisión.
    return this.prisma.client.$transaction(
      async (tx) => {
        const combat = await tx.combat.findFirst({
          where: {
            adventureRun: { party: { userId } },
            ...(combatId === undefined ? { status: 'ACTIVE' } : { id: combatId }),
          },
          select: combatSelect,
        });
        if (!combat && combatId === undefined) {
          const party = await tx.party.findUnique({ where: { userId }, select: { id: true } });
          if (!party) throw new NotFoundException({ code: 'PARTY_NOT_FOUND' });
        }
        return combat;
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async create(input: NewCombat) {
    try {
      return await this.prisma.client.$transaction(async (tx) => {
        const startedAt = new Date();
        const run = await tx.adventureRun.create({
          data: {
            party: { connect: { id: input.partyId, userId: input.userId } },
            adventureId: input.adventureId,
            contentVersion: input.contentVersion,
            status: input.runStatus,
            startedAt,
            finishedAt: input.runStatus === 'ACTIVE' ? null : startedAt,
          },
          select: { id: true },
        });
        const combat = await tx.combat.create({
          data: {
            adventureRunId: run.id,
            encounterId: input.encounterId,
            encounterIndex: 0,
            status: input.status,
            snapshot: input.snapshot,
            version: 0,
          },
          select: { id: true, version: true },
        });
        return { combatId: combat.id, adventureRunId: run.id, version: combat.version };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002' &&
        activeRunViolation.safeParse(error.meta).success
      ) {
        throw new ConflictException({ code: 'ACTIVE_COMBAT_EXISTS' });
      }
      throw error;
    }
  }

  async save(input: CombatUpdate): Promise<void> {
    await this.prisma.client.$transaction(async (tx) => {
      const activeRun = {
        id: input.adventureRunId,
        party: { userId: input.userId },
        status: 'ACTIVE',
      } satisfies Prisma.AdventureRunWhereInput;
      const combat = await tx.combat.updateMany({
        where: {
          id: input.combatId,
          version: input.expectedVersion,
          status: 'ACTIVE',
          adventureRunId: input.adventureRunId,
          adventureRun: activeRun,
        },
        data: { snapshot: input.snapshot, status: input.status, version: { increment: 1 } },
      });
      if (combat.count !== 1) throw new ConflictException({ code: 'COMBAT_VERSION_CONFLICT' });

      if (input.runStatus !== 'ACTIVE') {
        const run = await tx.adventureRun.updateMany({
          where: activeRun,
          data: { status: input.runStatus, finishedAt: new Date() },
        });
        if (run.count !== 1) throw new ConflictException({ code: 'COMBAT_VERSION_CONFLICT' });
      }
    });
  }
}
