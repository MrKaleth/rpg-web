import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { isRunConflict, rethrowTransactionError } from '../adventures/run-errors.js';
import {
  finishRun,
  insertEncounter,
  lockRun,
  readRun,
  runSelect,
  updateCombat,
  writeRun,
  type CombatWrite,
  type RunRecord,
} from '../adventures/run-persistence.js';

interface NewCombat extends CombatWrite {
  partyId: string;
  expectedRunCount: number;
  adventureId: string;
  contentVersion: string;
  encounterId: string;
  legacy: boolean;
}

interface CombatUpdate extends CombatWrite {
  combatId: string;
  adventureRunId: string;
  encounterIndex: number;
  expectedVersion: number;
}

@Injectable()
export class CombatRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  getParty(userId: string) {
    return this.prisma.client
      .$transaction(
        (tx) =>
          tx.party.findUnique({
            where: { userId },
            select: {
              id: true,
              _count: { select: { adventureRuns: true } },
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
                select: runSelect,
              },
            },
          }),
        { isolationLevel: 'RepeatableRead' },
      )
      .catch(rethrowTransactionError);
  }

  find(userId: string, combatId?: string): Promise<RunRecord | null> {
    // Solo la consulta histórica de combate activo distingue la falta de grupo.
    if (combatId === undefined)
      return readRun(this.prisma.client, userId, { status: 'ACTIVE' }, true);
    return readRun(this.prisma.client, userId, { combats: { some: { id: combatId } } });
  }

  async create(input: NewCombat): Promise<RunRecord> {
    const { userId, partyId, adventureId, contentVersion } = input;
    try {
      const saved = await writeRun(this.prisma.client, async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM parties WHERE id = ${partyId}::uuid AND user_id = ${userId}::uuid
          FOR UPDATE
        `;
        if (!locked.length) throw new NotFoundException({ code: 'PARTY_NOT_FOUND' });
        // Una derrota inmediata ya no figura en el índice de aventuras activas.
        // Tras esperar al otro inicio, su intento sí cuenta en el historial del grupo.
        const currentCount = await tx.adventureRun.count({ where: { partyId } });
        if (currentCount !== input.expectedRunCount) return null;

        const run = await tx.adventureRun.create({
          data: {
            party: { connect: { id: partyId, userId } },
            adventureId,
            contentVersion,
            status: 'ACTIVE',
          },
          select: { id: true, startedAt: true },
        });
        return insertEncounter(
          tx,
          { ...input, adventureRunId: run.id, encounterIndex: 0 },
          run.startedAt,
        );
      });
      if (saved) return saved;
    } catch (error) {
      if (!isRunConflict(error, 'AdventureRun')) throw error;
    }
    // Siempre fuera de la transacción, incluso si el índice único provocó un rollback.
    if (input.legacy) {
      const active = await this.prisma.client.combat
        .findFirst({
          where: {
            status: 'ACTIVE',
            adventureRun: { status: 'ACTIVE', partyId, party: { userId } },
          },
          select: { id: true },
        })
        .catch(rethrowTransactionError);
      if (active) throw new ConflictException({ code: 'ACTIVE_COMBAT_EXISTS' });
    }
    throw new ConflictException({ code: 'ACTIVE_ADVENTURE_EXISTS' });
  }

  save(input: CombatUpdate): Promise<void> {
    return writeRun(this.prisma.client, async (tx) => {
      const expected = {
        id: input.combatId,
        encounterIndex: input.encounterIndex,
        version: input.expectedVersion,
        status: 'ACTIVE',
      } as const;
      const code = 'COMBAT_VERSION_CONFLICT';
      const startedAt = await lockRun(tx, input, expected, code);
      await updateCombat(
        tx,
        input,
        expected,
        { status: input.status, snapshot: input.snapshot },
        code,
      );
      await finishRun(tx, input, input.runStatus, startedAt, code);
    });
  }
}
