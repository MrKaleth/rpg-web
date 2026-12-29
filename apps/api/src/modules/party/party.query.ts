import type { Prisma } from '../../generated/prisma/client.js';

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
