import { isDeepStrictEqual } from 'node:util';
import {
  calculateLevelUp,
  getLevelProgress,
  ProgressionError,
  type ProgressionInput,
} from '@rpg/engine';
import { Prisma } from '../../generated/prisma/client.js';

export const progressionFields = {
  id: true,
  classId: true,
  level: true,
  experience: true,
  maxHp: true,
  constitution: true,
} satisfies Prisma.CharacterSelect;

type Participant = ProgressionInput & { readonly id: string };

// El grupo ya está bloqueado. Solo la regularización incluye también las reservas.
export function lockCharacters(
  tx: Prisma.TransactionClient,
  partyId: string,
  ids?: readonly string[],
) {
  if (ids?.length === 0) throw new ProgressionError('PROGRESSION_STATE_INCONSISTENT');
  const filter = ids
    ? Prisma.sql`AND id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`
    : Prisma.empty;
  return tx.$queryRaw<Participant[]>`
    SELECT id, class_id AS "classId", level, experience, max_hp AS "maxHp", constitution
    FROM characters WHERE party_id = ${partyId}::uuid ${filter}
    ORDER BY id ASC FOR UPDATE
  `;
}

export function planProgression(character: Participant, xp: number) {
  // La concesión no debe ocultar un nivel incoherente antes de la victoria.
  getLevelProgress(character.experience, character.level);
  if (!Number.isInteger(xp) || xp < 0) throw new ProgressionError('PROGRESSION_STATE_INCONSISTENT');
  const experience = character.experience + xp;
  const { level, maxHp, changed } = calculateLevelUp({ ...character, experience });
  return {
    id: character.id,
    xp,
    improvement: changed ? { level, maxHp } : undefined,
    expected: { ...character, experience, level, maxHp },
  };
}

export async function verifyProgression(
  tx: Prisma.TransactionClient,
  partyId: string,
  plans: readonly ReturnType<typeof planProgression>[],
) {
  const saved = await tx.character.findMany({
    where: { partyId, id: { in: plans.map((plan) => plan.id) } },
    orderBy: { id: 'asc' },
    select: progressionFields,
  });
  if (
    !isDeepStrictEqual(
      saved,
      plans.map((plan) => plan.expected),
    )
  ) {
    throw new ProgressionError('PROGRESSION_STATE_INCONSISTENT');
  }
}
