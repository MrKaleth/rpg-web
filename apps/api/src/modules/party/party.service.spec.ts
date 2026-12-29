import { Test } from '@nestjs/testing';
import { beforeEach, expect, it, vi } from 'vitest';
import { PrismaService } from '../../database/prisma.service.js';
import { CurrentUserService } from '../users/current-user.service.js';
import { PartyService } from './party.service.js';

const findUnique = vi.fn();
const $transaction = vi.fn((read: (tx: unknown) => unknown) => read({ party: { findUnique } }));
const getCurrentUserId = vi.fn();
const party = { id: 'party', name: 'Fellowship', gold: 9 };
let service: PartyService;

beforeEach(async () => {
  $transaction.mockClear();
  findUnique.mockReset();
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
  findUnique.mockResolvedValue({ ...party, characters: [] });
  await expect(service.getParty()).resolves.toEqual({ ...party, characters: [] });
  expect(getCurrentUserId).toHaveBeenCalledOnce();
  expect($transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), {
    isolationLevel: 'RepeatableRead',
  });
  expect(findUnique).toHaveBeenCalledExactlyOnceWith({
    where: { userId: 'current-user' },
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
  const reserve = {
    ...hero,
    id: 'reserve',
    name: 'Ada',
    companionId: 'ada',
    isProtagonist: false,
    partySlot: null,
  };
  findUnique.mockResolvedValue({
    ...party,
    userId: 'current-user',
    createdAt: new Date(),
    characters: [hero, reserve].map((character) => ({
      ...character,
      ...attributes,
      partyId: party.id,
      updatedAt: new Date(),
    })),
  });
  await expect(service.getParty()).resolves.toStrictEqual({
    ...party,
    characters: [
      { ...hero, attributes },
      { ...reserve, attributes },
    ],
  });
});

it('distinguishes a missing party from an empty one', async () => {
  findUnique.mockResolvedValue(null);
  await expect(service.getParty()).rejects.toMatchObject({
    status: 404,
    response: { code: 'PARTY_NOT_FOUND' },
  });
});
