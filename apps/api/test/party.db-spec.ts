import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { it, vi } from 'vitest';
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
    level: 4,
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
    data: { partyId: otherParty.id, name: 'Finn', classId: 'wizard', maxHp: 8, ...attributes },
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
      character('Zev', 0),
      character('Bren', 2),
      character('Ada', null, first),
      character('Ada', null, second),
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

    await http
      .get('/api/party')
      .query({ userId: other.id, partyId: otherParty.id, username: other.username })
      .set('X-User-Id', other.id)
      .expect(200, { ...party, characters });
    await http.get(`/api/party/${otherParty.id}`).expect(404);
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
