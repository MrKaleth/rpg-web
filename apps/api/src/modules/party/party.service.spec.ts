import { Test } from '@nestjs/testing';
import { beforeEach, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service.js';
import { CurrentUserService } from '../users/current-user.service.js';
import { PartyService } from './party.service.js';

const findFirst = vi.fn();
const $transaction = vi.fn((read: (tx: unknown) => unknown) => read({ party: { findFirst } }));
const getCurrentUserId = vi.fn();
const party = { id: 'party', name: 'Fellowship', gold: 9 };
const attributes = {
  strength: 8,
  dexterity: 9,
  constitution: 10,
  intelligence: 11,
  wisdom: 12,
  charisma: 13,
};
const hero = {
  id: 'hero',
  name: 'Zev',
  classId: 'wizard',
  companionId: null,
  isProtagonist: true,
  partySlot: 0,
  level: 2,
  experience: 480,
  maxHp: 14,
};
const atCap = {
  levelCap: 2,
  isAtLevelCap: true,
  currentLevelExperience: 300,
  nextLevelExperience: null,
  experienceToNextLevel: null,
};
const firstLevel = {
  levelCap: 2,
  isAtLevelCap: false,
  currentLevelExperience: 0,
  nextLevelExperience: 300,
};
let service: PartyService;

beforeEach(async () => {
  $transaction.mockClear();
  findFirst.mockReset();
  getCurrentUserId.mockReset().mockResolvedValue('current-user');
  const module = await Test.createTestingModule({
    providers: [
      PartyService,
      { provide: CurrentUserService, useValue: { getCurrentUserId } },
      { provide: PrismaService, useValue: { client: { $transaction } } },
    ],
  }).compile();
  service = module.get(PartyService);
});

it('selects only the current party and its ordered character fields in a consistent transaction', async () => {
  findFirst.mockResolvedValue({ ...party, characters: [] });
  await expect(service.getParty()).resolves.toEqual({ ...party, characters: [] });
  expect(getCurrentUserId).toHaveBeenCalledOnce();
  expect($transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
    isolationLevel: 'RepeatableRead',
  });
  expect(findFirst).toHaveBeenCalledExactlyOnceWith({
    where: { userId: 'current-user', campaignRunId: null },
    select: {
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
    },
  });
});

it('groups attributes, preserves slot zero and nulls, and excludes internal fields', async () => {
  const reserve = {
    ...hero,
    id: 'reserve',
    name: 'Ada',
    companionId: 'ada',
    isProtagonist: false,
    partySlot: null,
    classId: 'cleric',
    level: 1,
    experience: 400,
    maxHp: 10,
  };
  findFirst.mockResolvedValue({
    ...party,
    userId: 'current-user',
    createdAt: new Date(),
    characters: [hero, reserve].map((character) => ({
      ...character,
      ...attributes,
      partyId: party.id,
      protagonistOrdinal: null,
      updatedAt: new Date(),
    })),
  });
  await expect(service.getParty()).resolves.toStrictEqual({
    ...party,
    characters: [
      { ...hero, attributes, progression: atCap, resourceLimits: { spell_slot_1: 3 } },
      {
        ...reserve,
        attributes,
        progression: { ...firstLevel, experienceToNextLevel: 0 },
        resourceLimits: { spell_slot_1: 2 },
      },
    ],
  });
});

it.each([
  ['fighter', 1, 0, { ...firstLevel, experienceToNextLevel: 300 }, {}],
  ['wizard', 1, 200, { ...firstLevel, experienceToNextLevel: 100 }, { spell_slot_1: 2 }],
  ['cleric', 1, 299, { ...firstLevel, experienceToNextLevel: 1 }, { spell_slot_1: 2 }],
  ['fighter', 2, 300, atCap, {}],
  ['cleric', 2, 400, atCap, { spell_slot_1: 3 }],
  ['wizard', 2, 900, atCap, { spell_slot_1: 3 }],
  ['fighter', 2, 2_147_483_647, atCap, {}],
] as const)(
  'projects %s at level %i with %i XP without changing the source',
  async (classId, level, experience, progression, resourceLimits) => {
    const character = { ...hero, classId, level, experience };
    const record = Object.freeze({ ...character, ...attributes, protagonistOrdinal: null });
    findFirst.mockResolvedValue({ ...party, characters: [record] });
    await expect(service.getParty()).resolves.toStrictEqual({
      ...party,
      characters: [{ ...character, attributes, progression, resourceLimits }],
    });
    expect(findFirst).toHaveBeenCalledOnce();
  },
);

it('distinguishes a missing party from an empty one', async () => {
  findFirst.mockResolvedValue(null);
  await expect(service.getParty()).rejects.toMatchObject({
    status: 404,
    response: { code: 'PARTY_NOT_FOUND' },
  });
});
