import { isDeepStrictEqual } from 'node:util';
import {
  calculateLevelUp,
  getLevelProgress,
  ProgressionError,
  type ProgressionInput,
} from '@rpg/engine';
import { Prisma } from '../../generated/prisma/client.js';
import { checkClassicOrdinal, classicParty } from '../party/party.query.js';

export const progressionFields = {
  id: true,
  classId: true,
  level: true,
  experience: true,
  maxHp: true,
  constitution: true,
} satisfies Prisma.CharacterSelect;

type Participant = ProgressionInput & { readonly id: string };
export type PartyOwner = { partyId: string; userId: string };

// El grupo ya está bloqueado. Solo la regularización incluye también las reservas.
export async function lockCharacters(
  tx: Prisma.TransactionClient,
  { partyId, userId }: PartyOwner,
  ids?: readonly string[],
) {
  if (ids?.length === 0) throw new ProgressionError('PROGRESSION_STATE_INCONSISTENT');
  const filter = ids
    ? Prisma.sql`AND c.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`
    : Prisma.empty;
  const rows = await tx.$queryRaw<(Participant & { protagonistOrdinal: number | null })[]>`
    SELECT c.id, c.class_id AS "classId", c.level, c.experience, c.max_hp AS "maxHp",
           c.constitution, c.protagonist_ordinal AS "protagonistOrdinal"
    FROM characters c JOIN parties p ON p.id = c.party_id
    WHERE p.id = ${partyId}::uuid AND p.user_id = ${userId}::uuid
      AND p.campaign_run_id IS NULL ${filter}
    ORDER BY c.id ASC FOR UPDATE OF c
  `;
  return rows.map(({ protagonistOrdinal, ...character }) => {
    checkClassicOrdinal(protagonistOrdinal);
    return character;
  });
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
  { partyId, userId }: PartyOwner,
  plans: readonly ReturnType<typeof planProgression>[],
) {
  const saved = await tx.character.findMany({
    where: {
      partyId,
      party: classicParty(userId),
      protagonistOrdinal: null,
      id: { in: plans.map((plan) => plan.id) },
    },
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
