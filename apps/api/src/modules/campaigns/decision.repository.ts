import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { NarrativePosition, NarrativeTransition } from '@rpg/engine';
import { PrismaService } from '../../database/prisma.service.js';
import type { CampaignDecision, CampaignRun, Prisma } from '../../generated/prisma/client.js';
import { inconsistentCampaign, isDecisionConflict } from './campaign-errors.js';
import type { DecisionCommand } from './campaign-request.js';
import { loadRun, type CampaignRecord } from './campaign.repository.js';

type Tx = Prisma.TransactionClient;
export type LockedRun = Pick<
  CampaignRun,
  | 'id'
  | 'userId'
  | 'campaignId'
  | 'contentVersion'
  | 'version'
  | 'currentNodeId'
  | 'status'
  | 'createdAt'
  | 'updatedAt'
  | 'endedAt'
>;

function notFound(): never {
  throw new NotFoundException({ code: 'CAMPAIGN_RUN_NOT_FOUND' });
}

async function owned(tx: Tx, { campaignRunId: id, userId }: DecisionCommand) {
  const run = await tx.campaignRun.findUnique({
    where: { id, userId },
    select: {
      id: true,
      userId: true,
      campaignId: true,
      contentVersion: true,
      version: true,
      currentNodeId: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      endedAt: true,
    },
  });
  return run ?? notFound();
}

function receipt(tx: Tx, { userId, requestKey }: DecisionCommand) {
  return tx.campaignDecision.findUnique({ where: { userId_requestKey: { userId, requestKey } } });
}

// La fila puede haber cambiado mientras esperábamos. Nunca se descarta aquí por revisión o estado.
async function lock(tx: Tx, command: DecisionCommand) {
  await owned(tx, command);
  const rows = await tx.$queryRaw<LockedRun[]>`
   SELECT id,user_id AS "userId",campaign_id AS "campaignId",content_version AS "contentVersion",
          version,current_node_id AS "currentNodeId",status::text AS status,
          created_at AS "createdAt",updated_at AS "updatedAt",ended_at AS "endedAt"
     FROM campaign_runs
    WHERE id=${command.campaignRunId}::uuid AND user_id=${command.userId}::uuid
    FOR UPDATE`;
  return rows[0] ?? notFound();
}

export async function saveDecision(
  tx: Tx,
  command: DecisionCommand,
  run: CampaignRecord,
  next: { position: NarrativePosition; transition: NarrativeTransition },
) {
  const { campaignRunId: id, userId, requestKey, requestFingerprint, expectedVersion } = command;
  const { campaignId, contentVersion } = run;
  const { position, transition } = next;
  const now = new Date();
  if (now < run.updatedAt || now < run.createdAt) inconsistentCampaign();
  const result = await tx.campaignRun.updateMany({
    where: {
      id,
      userId,
      campaignId,
      contentVersion,
      status: 'ACTIVE',
      currentNodeId: transition.fromNodeId,
      version: { equals: expectedVersion, lt: 2147483647 },
    },
    data: { ...position, updatedAt: now, version: { increment: 1 } },
  });
  if (result.count !== 1) inconsistentCampaign();
  const expected: CampaignDecision = {
    id: randomUUID(),
    userId,
    campaignRunId: id,
    requestKey,
    requestFingerprint,
    contentVersion,
    ...transition,
    versionBefore: expectedVersion,
    versionAfter: expectedVersion + 1,
    createdAt: now,
  };
  await tx.campaignDecision.create({ data: expected });
  const saved = await loadRun(tx, userId, id);
  const confirmed = await tx.campaignDecision.findUnique({
    where: { id: expected.id, campaignRunId: id, userId },
  });
  if (
    !isDeepStrictEqual(saved, {
      ...run,
      ...position,
      version: expectedVersion + 1,
      updatedAt: now,
    }) ||
    !confirmed ||
    !isDeepStrictEqual(confirmed, expected)
  )
    inconsistentCampaign();
  return confirmed;
}

@Injectable()
export class DecisionRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async execute(
    command: DecisionCommand,
    replay: (run: LockedRun, row: CampaignDecision) => CampaignDecision,
    decide: (tx: Tx, run: LockedRun) => Promise<CampaignDecision>,
  ) {
    const client = this.prisma.client;
    try {
      return await client.$transaction(
        async (tx) => {
          const current = await lock(tx, command);
          // Sentencia independiente para ver el ganador tras la espera en Read Committed.
          const previous = await receipt(tx, command);
          if (previous) return replay(current, previous);
          return decide(tx, current);
        },
        { isolationLevel: 'ReadCommitted' },
      );
    } catch (error) {
      if (!isDecisionConflict(error)) throw error;
      // El cliente anterior ya ha hecho rollback. No se repite la escritura.
      return client.$transaction(
        async (tx) => {
          const current = await owned(tx, command);
          const winner = await receipt(tx, command);
          if (!winner) inconsistentCampaign();
          return replay(current, winner);
        },
        { isolationLevel: 'RepeatableRead' },
      );
    }
  }
}
