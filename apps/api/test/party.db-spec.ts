import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { expect, it, vi } from 'vitest';
import { configureApp } from '../src/configure-app.js';
import { assertLocalDevelopment } from '../src/database/database-config.js';
import { createPrismaClient } from '../src/database/prisma-client.js';
import { PrismaService } from '../src/database/prisma.service.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import { PartyModule } from '../src/modules/party/party.module.js';

const attributes = {
  strength: 16,
  dexterity: 12,
  constitution: 14,
  intelligence: 10,
  wisdom: 13,
  charisma: 8,
};

function character(name: string, partySlot: number | null, id = randomUUID()) {
  return {
    id,
    name,
    classId: 'fighter',
    companionId: partySlot === 0 ? null : id,
    isProtagonist: partySlot === 0,
    partySlot,
    level: 2,
    experience: 3000,
    maxHp: 34,
    attributes,
  };
}

async function checkParty(tx: Prisma.TransactionClient) {
  const user = await tx.user.create({ data: { username: randomUUID() } });
  const other = await tx.user.create({ data: { username: randomUUID() } });
  vi.stubEnv('DEV_USERNAME', user.username);

  const party = { id: randomUUID(), name: 'Test party', gold: 17 };
  const otherParty = { id: randomUUID(), name: 'Other party', userId: other.id };
  await tx.party.createMany({ data: [otherParty, { ...party, userId: user.id }] });
  await tx.character.create({
    // Esta incoherencia solo debe ser visible para el propietario de la otra party.
    data: {
      partyId: otherParty.id,
      name: 'Finn',
      classId: 'wizard',
      level: 2,
      maxHp: 8,
      ...attributes,
    },
  });
  const stored = () =>
    tx.party.findMany({
      where: { id: { in: [party.id, otherParty.id] } },
      orderBy: { id: 'asc' },
      include: { characters: { orderBy: { id: 'asc' } } },
    });

  const fixture = await Test.createTestingModule({ imports: [PartyModule] })
    .overrideProvider(PrismaService)
    .useValue({ client: tx })
    .compile();
  const app = fixture.createNestApplication<INestApplication<Server>>();
  configureApp(app);

  try {
    await app.init();
    const http = request(app.getHttpServer());
    await http.get('/api/party').expect(200, { ...party, characters: [] });

    const [first, second] = [randomUUID(), randomUUID()].sort();
    const characters = [
      { ...character('Zev', 0), level: 1, experience: 200, maxHp: 12 },
      { ...character('Bren', 2), classId: 'wizard', experience: 400, maxHp: 14 },
      { ...character('Ada', null, first), classId: 'cleric', level: 1, experience: 400, maxHp: 10 },
      { ...character('Ada', null, second), classId: 'cleric', experience: 900, maxHp: 17 },
      character('Kai', null),
    ];
    await tx.character.createMany({
      data: characters
        .map(({ attributes, ...fields }) => ({
          partyId: party.id,
          ...fields,
          ...attributes,
        }))
        .reverse(),
    });

    const firstLevel = {
      levelCap: 2,
      isAtLevelCap: false,
      currentLevelExperience: 0,
      nextLevelExperience: 300,
    };
    const atCap = {
      levelCap: 2,
      isAtLevelCap: true,
      currentLevelExperience: 300,
      nextLevelExperience: null,
      experienceToNextLevel: null,
    };
    const response = {
      ...party,
      characters: [
        {
          ...characters[0],
          progression: { ...firstLevel, experienceToNextLevel: 100 },
          resourceLimits: {},
        },
        { ...characters[1], progression: atCap, resourceLimits: { spell_slot_1: 3 } },
        {
          ...characters[2],
          progression: { ...firstLevel, experienceToNextLevel: 0 },
          resourceLimits: { spell_slot_1: 2 },
        },
        { ...characters[3], progression: atCap, resourceLimits: { spell_slot_1: 3 } },
        { ...characters[4], progression: atCap, resourceLimits: {} },
      ],
    };
    const before = await stored();
    await http
      .get('/api/party')
      .query({ userId: other.id, partyId: otherParty.id, username: other.username })
      .set('X-User-Id', other.id)
      .expect('Cache-Control', 'no-store')
      .expect(200, response);
    await http.get('/api/party').expect('Cache-Control', 'no-store').expect(200, response);
    await http.get(`/api/party/${otherParty.id}`).expect(404);
    vi.stubEnv('DEV_USERNAME', other.username);
    await http.get('/api/party').expect(500, { code: 'PROGRESSION_STATE_INCONSISTENT' });
    expect(await stored()).toStrictEqual(before);
  } finally {
    await app.close();
  }
}

it('GET /api/party returns only the configured party in slot, name and UUID order', async () => {
  assertLocalDevelopment();
  const prisma = createPrismaClient();
  const rollback = new Error('Rollback test data');
  try {
    await prisma.$transaction(async (tx) => {
      await checkParty(tx);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
  } finally {
    vi.unstubAllEnvs();
    await prisma.$disconnect();
  }
});
