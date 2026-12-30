import { isDeepStrictEqual } from 'node:util';
import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { partySelect } from '../party/party.query.js';
import { inconsistentCampaign } from './campaign-errors.js';
import type { createProtagonist } from './protagonist.factory.js';

const selection = {
  id: true,
  userId: true,
  campaignId: true,
  contentVersion: true,
  rulesetVersion: true,
  progressionMode: true,
  status: true,
  outcome: true,
  version: true,
  createdAt: true,
  updatedAt: true,
  endedAt: true,
  party: { select: { ...partySelect, userId: true, campaignRunId: true } },
} satisfies Prisma.CampaignRunSelect;

export type CampaignRecord = Prisma.CampaignRunGetPayload<{ select: typeof selection }>;
type NewRun = Pick<
  Prisma.CampaignRunUncheckedCreateInput,
  | 'userId'
  | 'campaignId'
  | 'contentVersion'
  | 'rulesetVersion'
  | 'progressionMode'
  | 'creationKey'
  | 'creationFingerprint'
>;

function owner(userId: string) {
  if (!userId) inconsistentCampaign();
  return { userId };
}

@Injectable()
export class CampaignRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  list(userId: string) {
    // Una sola vista para la partida, el grupo opcional y sus fichas, sin consultas por partida.
    return this.prisma.client.$transaction(
      (tx) =>
        tx.campaignRun.findMany({
          where: owner(userId),
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: selection,
        }),
      { isolationLevel: 'RepeatableRead' },
    );
  }

  find(userId: string, id: string) {
    if (!id) inconsistentCampaign();
    return this.prisma.client.$transaction(
      (tx) => tx.campaignRun.findUnique({ where: { id, ...owner(userId) }, select: selection }),
      { isolationLevel: 'RepeatableRead' },
    );
  }

  creation(userId: string, creationKey: string) {
    return this.prisma.client.campaignRun.findUnique({
      where: { userId_creationKey: { ...owner(userId), creationKey } },
      select: { id: true, creationFingerprint: true },
    });
  }

  insert(run: NewRun, hero: ReturnType<typeof createProtagonist>) {
    return this.prisma.client.$transaction(
      async (tx) => {
        const now = new Date();
        const initial = {
          ...run,
          createdAt: now,
          updatedAt: now,
          status: 'ACTIVE',
          version: 0,
          outcome: null,
          endedAt: null,
        } as const;
        const { id } = await tx.campaignRun.create({ data: initial, select: { id: true } });
        const group = { name: 'Grupo de campaña', gold: 0, userId: run.userId, campaignRunId: id };
        const { id: partyId } = await tx.party.create({ data: group, select: { id: true } });
        const { id: heroId } = await tx.character.create({
          data: { ...hero, partyId },
          select: { id: true },
        });

        // La relectura incluye las relaciones. Una comprobación fallida aborta también la clave.
        const saved = await tx.campaignRun.findUnique({
          where: { id, ...owner(run.userId) },
          select: { ...selection, creationKey: true, creationFingerprint: true },
        });
        if (!saved?.party) inconsistentCampaign();
        const { party, ...header } = saved;
        const { characters, ...persistedGroup } = party;
        if (
          !isDeepStrictEqual(header, { id, ...initial }) ||
          !isDeepStrictEqual(persistedGroup, { id: partyId, ...group }) ||
          !isDeepStrictEqual(characters, [{ id: heroId, ...hero }]) ||
          !hero.isProtagonist ||
          hero.protagonistOrdinal !== 1 ||
          hero.partySlot !== 0 ||
          hero.companionId !== null
        )
          inconsistentCampaign();
        return id;
      },
      { isolationLevel: 'ReadCommitted' },
    );
  }
}
