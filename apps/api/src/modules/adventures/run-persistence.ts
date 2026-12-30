import { ConflictException, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import type { CombatSnapshot } from '@rpg/engine';
import type {
  AdventureRunStatus,
  CombatStatus,
  Prisma,
  PrismaClient,
} from '../../generated/prisma/client.js';
import type { ContentService } from '../content/content.service.js';
import { checkClassicOrdinal, classicParty } from '../party/party.query.js';
import type { RewardPlan } from '../rewards/reward-plan.js';
import { grantReward } from '../rewards/reward.repository.js';
import { checkPlan, inconsistentReward, planReward } from '../rewards/reward.service.js';
import { encounterResult, inspectRun } from './adventure-state.js';
import { rethrowTransactionError } from './run-errors.js';

export const runSelect = {
  id: true,
  partyId: true,
  adventureId: true,
  contentVersion: true,
  status: true,
  startedAt: true,
  finishedAt: true,
  party: {
    select: { characters: { select: { id: true, classId: true, protagonistOrdinal: true } } },
  },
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

type RunHistory = Prisma.AdventureRunGetPayload<{ select: typeof runSelect }>;

// PrismaPg puede enviar relaciones hermanas en paralelo a una misma conexión.
// Consultamos el recibo en serie y bajo la misma transacción del intento propio.
export async function withReceipt(
  tx: Prisma.TransactionClient,
  history: RunHistory,
  userId: string,
) {
  const characters = history.party.characters.map(({ id, classId, protagonistOrdinal }) => {
    checkClassicOrdinal(protagonistOrdinal);
    return { id, classId };
  });
  const reward = await tx.adventureReward.findUnique({
    where: { adventureRunId: history.id, adventureRun: { party: classicParty(userId) } },
    select: { gold: true, experienceGrants: true, grantedAt: true },
  });
  return { ...history, party: { characters }, reward };
}

export type RunRecord = Awaited<ReturnType<typeof withReceipt>>;

export interface CombatWrite {
  partyId: string;
  adventureId: string;
  contentVersion: string;
  encounterId: string;
  reward: RewardPlan | null;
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
  return { id: adventureRunId, party: classicParty(userId) };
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
          where: { ...filter, party: classicParty(userId) },
          select: runSelect,
        });
        if (!run && requireParty) {
          const party = await tx.party.findFirst({
            where: classicParty(userId),
            select: { id: true },
          });
          if (!party) throw new NotFoundException({ code: 'PARTY_NOT_FOUND' });
        }
        return run ? withReceipt(tx, run, userId) : null;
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

export async function savedRun(tx: Prisma.TransactionClient, run: OwnedRun): Promise<RunRecord> {
  const history = await tx.adventureRun.findUniqueOrThrow({ where: owner(run), select: runSelect });
  return withReceipt(tx, history, run.userId);
}

interface ExpectedCombat {
  id: string;
  encounterIndex: number;
  version: number;
  status: 'ACTIVE' | 'VICTORY';
}

export async function lockParty(
  tx: Prisma.TransactionClient,
  { partyId, userId }: Pick<CombatWrite, 'partyId' | 'userId'>,
) {
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM parties WHERE id = ${partyId}::uuid AND user_id = ${userId}::uuid
      AND campaign_run_id IS NULL
    FOR UPDATE
  `;
  if (!locked.length) throw new NotFoundException({ code: 'PARTY_NOT_FOUND' });
}

export async function lockRun(
  tx: Prisma.TransactionClient,
  run: OwnedRun,
  expected: ExpectedCombat,
  code: WriteConflict,
) {
  // El join comprueba la propiedad sin bloquear el grupo en los turnos ordinarios.
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT r.id FROM adventure_runs r
    JOIN parties p ON p.id = r.party_id
    WHERE r.id = ${run.adventureRunId}::uuid AND p.user_id = ${run.userId}::uuid
      AND p.campaign_run_id IS NULL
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
      partyId: true,
      adventureId: true,
      contentVersion: true,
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
  if (
    await tx.adventureReward.findUnique({
      where: { adventureRunId: run.adventureRunId, adventureRun: owner(run) },
      select: { adventureRunId: true },
    })
  )
    inconsistentReward('Active run already has a receipt');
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
  return current;
}

type EncounterWrite = OwnedRun & CombatWrite & { encounterIndex: number };

function verifyResult(content: ContentService, input: CombatWrite, index: number) {
  const definition = content.adventure(input.adventureId, input.contentVersion);
  const { write } = encounterResult(definition, index, input.snapshot);
  if (
    write.encounterId !== input.encounterId ||
    write.status !== input.status ||
    write.runStatus !== input.runStatus
  ) {
    inconsistentReward('Encounter result does not match the pinned definition');
  }
  checkPlan(write.reward, input.reward);
}

export async function lockEncounter(
  tx: Prisma.TransactionClient,
  input: EncounterWrite,
  expected: ExpectedCombat,
  code: WriteConflict,
  content: ContentService,
) {
  if (input.reward) await lockParty(tx, input);
  const current = await lockRun(tx, input, expected, code);
  if (
    current.partyId !== input.partyId ||
    current.adventureId !== input.adventureId ||
    current.contentVersion !== input.contentVersion
  ) {
    throw new ConflictException({ code });
  }
  verifyResult(content, input, input.encounterIndex);
  if (input.reward) {
    // Hay que leer el primer snapshot antes de sobrescribirlo en aventuras de un solo encuentro.
    const { adventure, originalPlayers } = inspectRun(await savedRun(tx, input), content);
    checkPlan(planReward(adventure.rewards, originalPlayers), input.reward);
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

export async function finishEncounter(
  tx: Prisma.TransactionClient,
  run: EncounterWrite,
  startedAt: Date,
  code: WriteConflict,
  content: ContentService,
) {
  await finishRun(tx, run, run.runStatus, startedAt, code);
  if (!run.reward) return;
  await grantReward(tx, run, run.reward);
  // Comprueba la respuesta con el historial y el recibo realmente insertados antes del commit.
  const saved = await savedRun(tx, run);
  inspectRun(saved, content);
  return saved;
}

export async function insertEncounter(
  tx: Prisma.TransactionClient,
  run: EncounterWrite,
  startedAt: Date,
  content: ContentService,
): Promise<RunRecord> {
  const { adventureRunId, encounterIndex, encounterId, status, snapshot } = run;
  if (encounterIndex === 0) verifyResult(content, run, 0);
  await tx.combat.create({
    data: { adventureRunId, encounterIndex, encounterId, status, snapshot, version: 0 },
    select: { id: true },
  });
  return (
    (await finishEncounter(tx, run, startedAt, 'ADVENTURE_STATE_CONFLICT', content)) ??
    savedRun(tx, run)
  );
}
