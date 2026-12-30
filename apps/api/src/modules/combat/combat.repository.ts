import { isDeepStrictEqual } from 'node:util';
import { getLevelProgress, ProgressionError } from '@rpg/engine';
import type { CharacterInput } from './combatant.factory.js';
import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { ContentService } from '../content/content.service.js';
import { classicParty, classicPartyById } from '../party/party.query.js';
import { isRunConflict, rethrowTransactionError } from '../adventures/run-errors.js';
import {
  finishEncounter,
  insertEncounter,
  lockEncounter,
  lockParty,
  readRun,
  runSelect,
  updateCombat,
  writeRun,
  withReceipt,
  type CombatWrite,
  type RunRecord,
} from '../adventures/run-persistence.js';

const activeCharacters = {
  where: { partySlot: { not: null } },
  orderBy: { partySlot: 'asc' },
} as const;
const characterFields = {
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
} as const;

interface NewCombat extends CombatWrite {
  expectedRunCount: number;
  expectedCharacters: readonly CharacterInput[];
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
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ContentService) private readonly content: ContentService,
  ) {}

  getParty(userId: string) {
    return this.prisma.client
      .$transaction(
        async (tx) => {
          const party = await tx.party.findFirst({
            where: classicParty(userId),
            select: {
              id: true,
              _count: {
                select: {
                  adventureRuns: true,
                  // Ninguna ficha clásica puede tener ordinal, ni siquiera en reserva.
                  characters: { where: { protagonistOrdinal: { not: null } } },
                },
              },
              characters: { ...activeCharacters, select: characterFields },
              adventureRuns: {
                where: { status: 'ACTIVE' },
                select: runSelect,
              },
            },
          });
          if (!party) return null;
          if (party._count.characters !== 0)
            throw new ProgressionError('PROGRESSION_STATE_INCONSISTENT');
          const active = party.adventureRuns[0];
          return {
            ...party,
            _count: { adventureRuns: party._count.adventureRuns },
            adventureRuns: active ? [await withReceipt(tx, active, userId)] : [],
          };
        },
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
        await lockParty(tx, input);
        // Una derrota inmediata ya no figura en el índice de aventuras activas.
        // Tras esperar al otro inicio, su intento sí cuenta en el historial del grupo.
        const scope = { partyId, party: classicParty(userId) };
        const currentCount = await tx.adventureRun.count({ where: scope });
        if (currentCount !== input.expectedRunCount) return null;

        // La regularización no cambia el número de intentos. Comparamos solo la
        // entrada de la factoría, sin volver a tirar iniciativa ni invalidar por XP.
        const current = await tx.character.findMany({
          ...activeCharacters,
          where: { ...activeCharacters.where, ...scope, protagonistOrdinal: null },
          select: { ...characterFields, experience: true },
        });
        const characters = current.map(({ experience, ...character }) => {
          getLevelProgress(experience, character.level);
          return character;
        });
        if (!isDeepStrictEqual(characters, input.expectedCharacters)) {
          throw new ConflictException({ code: 'ADVENTURE_STATE_CONFLICT' });
        }
        const run = await tx.adventureRun.create({
          data: {
            party: { connect: classicPartyById(partyId, userId) },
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
          this.content,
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
            adventureRun: { status: 'ACTIVE', partyId, party: classicParty(userId) },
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
      const startedAt = await lockEncounter(tx, input, expected, code, this.content);
      await updateCombat(
        tx,
        input,
        expected,
        { status: input.status, snapshot: input.snapshot },
        code,
      );
      await finishEncounter(tx, input, startedAt, code, this.content);
    });
  }
}
