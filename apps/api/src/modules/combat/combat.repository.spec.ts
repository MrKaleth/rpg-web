import { Test } from '@nestjs/testing';
import { expect, it, vi } from 'vitest';
import { devCharacters } from '../../../prisma/development-data.js';
import { runFixture } from '../../../test/adventure-run.fixture.js';
import { PrismaService } from '../../database/prisma.service.js';
import { ContentService } from '../content/content.service.js';
import { CombatRepository } from './combat.repository.js';
import type { CharacterInput } from './combatant.factory.js';

const fields = {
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
} satisfies Record<keyof CharacterInput, true>;

function activeCharacters(): CharacterInput[] {
  return devCharacters.map((row) => {
    const {
      id,
      name,
      classId,
      partySlot,
      level,
      maxHp,
      strength,
      dexterity,
      constitution,
      intelligence,
      wisdom,
      charisma,
    } = row;
    return {
      id,
      name,
      classId,
      partySlot,
      level,
      maxHp,
      strength,
      dexterity,
      constitution,
      intelligence,
      wisdom,
      charisma,
    };
  });
}

async function setup() {
  const run = runFixture('ACTIVE', 'ACTIVE');
  const current = activeCharacters().map((character) => ({ ...character, experience: 0 }));
  const tx = {
    $queryRaw: vi.fn().mockResolvedValue([{ id: run.partyId }]),
    party: {
      findFirst: vi.fn().mockResolvedValue({
        id: run.partyId,
        characters: activeCharacters(),
        adventureRuns: [],
        _count: { adventureRuns: 0, characters: 0 },
      }),
    },
    adventureRun: {
      findFirst: vi.fn().mockResolvedValue(null),
      count: vi.fn().mockResolvedValue(0),
      create: vi.fn().mockResolvedValue({ id: run.id, startedAt: run.startedAt }),
      findUniqueOrThrow: vi.fn().mockResolvedValue({
        ...run,
        party: {
          characters: run.party.characters.map((hero) => ({ ...hero, protagonistOrdinal: null })),
        },
      }),
    },
    character: { findMany: vi.fn().mockResolvedValue(current) },
    combat: { create: vi.fn().mockResolvedValue({ id: run.combats[0].id }) },
    adventureReward: { findUnique: vi.fn().mockResolvedValue(null) },
  };
  const client = {
    $transaction: vi.fn((work: (transaction: typeof tx) => Promise<unknown>) => work(tx)),
  };
  const module = await Test.createTestingModule({
    providers: [CombatRepository, ContentService, { provide: PrismaService, useValue: { client } }],
  }).compile();
  const repository = module.get(CombatRepository);
  const party = await repository.getParty('user');
  if (!party) throw new Error('Missing fixture party');
  const create = () =>
    repository.create({
      userId: 'user',
      partyId: party.id,
      expectedRunCount: party._count.adventureRuns,
      expectedCharacters: party.characters,
      legacy: false,
      adventureId: run.adventureId,
      contentVersion: run.contentVersion,
      encounterId: run.combats[0].encounterId,
      snapshot: run.combats[0].snapshot,
      status: 'ACTIVE',
      runStatus: 'ACTIVE',
      reward: null,
    });
  return { client, tx, create, current, run, repository };
}

it('restricts active combat and historical lookup to the classic party before checking versions', async () => {
  const { tx, repository } = await setup();
  const party = { userId: 'user', campaignRunId: null };
  await expect(repository.find('user', 'combat-id')).resolves.toBeNull();
  await expect(repository.find('user')).resolves.toBeNull();
  expect(tx.adventureRun.findFirst).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ where: { party, combats: { some: { id: 'combat-id' } } } }),
  );
  expect(tx.adventureRun.findFirst).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ where: { party, status: 'ACTIVE' } }),
  );
  expect(tx.party.findFirst).toHaveBeenLastCalledWith({ where: party, select: { id: true } });
  expect(tx.adventureReward.findUnique).not.toHaveBeenCalled();
});

it('rejects narrative ordinals in any classic slot before starting a combat', async () => {
  const { tx, repository } = await setup();
  tx.party.findFirst.mockResolvedValueOnce({
    characters: activeCharacters(),
    adventureRuns: [],
    _count: { adventureRuns: 0, characters: 1 },
  });
  await expect(repository.getParty('user')).rejects.toMatchObject({
    code: 'PROGRESSION_STATE_INCONSISTENT',
  });
  expect(tx.adventureRun.create).not.toHaveBeenCalled();
});

it('rechecks active slots after locking the party and accepts XP changes within a level', async () => {
  const { client, tx, current, create, run } = await setup();
  current[1].experience = 299;
  await expect(create()).resolves.toEqual(run);
  expect(client.$transaction).toHaveBeenLastCalledWith(expect.any(Function), {
    isolationLevel: 'ReadCommitted',
  });
  const active = { where: { partySlot: { not: null } }, orderBy: { partySlot: 'asc' } };
  const party = { userId: 'user', campaignRunId: null };
  expect(tx.party.findFirst).toHaveBeenCalledExactlyOnceWith({
    where: party,
    select: expect.objectContaining({
      characters: { ...active, select: fields },
      _count: {
        select: {
          adventureRuns: true,
          characters: { where: { protagonistOrdinal: { not: null } } },
        },
      },
    }),
  });
  expect(tx.$queryRaw).toHaveBeenCalledExactlyOnceWith(expect.any(Array), run.partyId, 'user');
  expect(tx.$queryRaw).toHaveBeenCalledBefore(tx.character.findMany);
  expect(tx.character.findMany).toHaveBeenCalledExactlyOnceWith({
    where: { ...active.where, partyId: run.partyId, party, protagonistOrdinal: null },
    orderBy: active.orderBy,
    select: { ...fields, experience: true },
  });
  expect(tx.character.findMany).toHaveBeenCalledBefore(tx.adventureRun.create);
  expect(tx.adventureRun.count).toHaveBeenCalledExactlyOnceWith({
    where: { party, partyId: run.partyId },
  });
  expect(tx.adventureRun.create).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      data: expect.objectContaining({ party: { connect: { id: run.partyId, AND: party } } }),
    }),
  );
  expect(tx.adventureRun.findUniqueOrThrow).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ where: { id: run.id, party } }),
  );
  expect(tx.adventureReward.findUnique).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ where: { adventureRunId: run.id, adventureRun: { party } } }),
  );
  expect(tx.combat.create).toHaveBeenCalledOnce();
});

it.each([
  { id: 'replacement' },
  { name: 'New name' },
  { classId: 'wizard' },
  { partySlot: 4 },
  { level: 2, experience: 300 },
  { maxHp: 17 },
  { strength: 13 },
  { dexterity: 13 },
  { constitution: 13 },
  { intelligence: 13 },
  { wisdom: 13 },
  { charisma: 15 },
  'removed',
  'added',
] as const)('rejects stale party state %j before inserting either row', async (change) => {
  const { tx, current, create } = await setup();
  if (change === 'removed') current.pop();
  else if (change === 'added') current.push({ ...current[0], id: 'other', partySlot: 3 });
  else Object.assign(current[1], change);
  await expect(create()).rejects.toMatchObject({
    status: 409,
    response: { code: 'ADVENTURE_STATE_CONFLICT' },
  });
  expect(tx.adventureRun.create).not.toHaveBeenCalled();
  expect(tx.combat.create).not.toHaveBeenCalled();
});

it('rejects inconsistent XP before comparing the stale character or writing', async () => {
  const { tx, current, create } = await setup();
  current[1].level = 2;
  current[1].experience = 299;
  await expect(create()).rejects.toMatchObject({ code: 'PROGRESSION_STATE_INCONSISTENT' });
  expect(tx.adventureRun.create).not.toHaveBeenCalled();
  expect(tx.combat.create).not.toHaveBeenCalled();
});
