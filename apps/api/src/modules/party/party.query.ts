import { ProgressionError } from '@rpg/engine';
import type { Prisma } from '../../generated/prisma/client.js';

// El índice parcial de parties garantiza un solo grupo clásico por usuario.
export function classicParty(userId: string) {
  if (!userId) throw new Error('Missing party owner');
  return { userId, campaignRunId: null };
}

// PartyWhereUniqueInput admite el NULL del índice parcial dentro de AND.
// La PK identifica la fila y el predicado comprueba el propietario y el ámbito.
export function classicPartyById(id: string, userId: string) {
  return { id, AND: classicParty(userId) } satisfies Prisma.PartyWhereUniqueInput;
}

export function checkClassicOrdinal(ordinal: number | null): void {
  if (ordinal !== null) throw new ProgressionError('PROGRESSION_STATE_INCONSISTENT');
}

export const partySelect = {
  id: true,
  name: true,
  gold: true,
  characters: {
    orderBy: [{ partySlot: { sort: 'asc', nulls: 'last' } }, { name: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      name: true,
      classId: true,
      companionId: true,
      isProtagonist: true,
      protagonistOrdinal: true,
      partySlot: true,
      level: true,
      experience: true,
      maxHp: true,
      strength: true,
      dexterity: true,
      constitution: true,
      intelligence: true,
      wisdom: true,
      charisma: true,
    },
  },
} satisfies Prisma.PartySelect;

export type PartyRecord = Prisma.PartyGetPayload<{ select: typeof partySelect }>;
