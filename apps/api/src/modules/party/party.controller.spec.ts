import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { configureApp } from '../../configure-app.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PartyModule } from './party.module.js';

const findUser = vi.fn();
const findParty = vi.fn();
let app: INestApplication<Server>;

beforeEach(async () => {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('DEV_USERNAME', 'scout');
  findUser.mockReset().mockResolvedValue({ id: 'scout-id' });
  findParty.mockReset();
  const client = {
    user: { findUnique: findUser },
    $transaction: (read: (tx: unknown) => unknown) => read({ party: { findFirst: findParty } }),
  };
  const fixture = await Test.createTestingModule({ imports: [PartyModule] })
    .overrideProvider(PrismaService)
    .useValue({ client })
    .compile();
  app = fixture.createNestApplication<INestApplication<Server>>();
  configureApp(app);
  await app.init();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await app.close();
});

it('GET /api/party ignores client identifiers and only serves the configured user', async () => {
  const party = { id: 'scout-party', name: 'Scouts', gold: 0, characters: [] };
  findParty.mockResolvedValue(party);
  const http = request(app.getHttpServer());
  await http
    .get('/api/party')
    .query({ userId: 'other', username: 'other', partyId: 'other', campaignRunId: 'other' })
    .set('X-User-Id', 'other')
    .expect('Cache-Control', 'no-store')
    .expect(200, party);
  await http.get('/api/party/other').expect(404);
  expect(findUser).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ where: { username: 'scout' } }),
  );
  expect(findParty).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ where: { userId: 'scout-id', campaignRunId: null } }),
  );
});

it('rejects production access before querying either table', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  await request(app.getHttpServer()).get('/api/party').expect(403, { code: 'DEV_ACCESS_DISABLED' });
  expect(findUser).not.toHaveBeenCalled();
  expect(findParty).not.toHaveBeenCalled();
});

it('propagates distinct not-found codes for users and parties', async () => {
  const http = request(app.getHttpServer());
  findUser.mockResolvedValueOnce(null);
  await http.get('/api/party').expect(404, { code: 'DEV_USER_NOT_FOUND' });
  expect(findParty).not.toHaveBeenCalled();
  findParty.mockResolvedValue(null);
  await http.get('/api/party').expect(404, { code: 'PARTY_NOT_FOUND' });
});

it.each([
  [{ protagonistOrdinal: 1 }, 'PROGRESSION_STATE_INCONSISTENT'],
  [{ level: 2, experience: 299 }, 'PROGRESSION_STATE_INCONSISTENT'],
  [{ level: 3, experience: 900 }, 'UNSUPPORTED_PROGRESSION_LEVEL'],
  [{ classId: 'missing' }, 'UNSUPPORTED_PROGRESSION_CLASS'],
  [{ experience: -1 }, 'PROGRESSION_STATE_INCONSISTENT'],
  [{ experience: 1.5 }, 'PROGRESSION_STATE_INCONSISTENT'],
  [{ experience: 2_147_483_648 }, 'PROGRESSION_VALUE_OVERFLOW'],
  [{ maxHp: 0 }, 'PROGRESSION_STATE_INCONSISTENT'],
  [{ maxHp: 32_767, experience: 400 }, 'PROGRESSION_VALUE_OVERFLOW'],
] as const)(
  'reports invalid progression %j without exposing or repairing the character',
  async (change, code) => {
    const character = Object.freeze({
      protagonistOrdinal: null,
      classId: 'fighter',
      level: 1,
      experience: 0,
      maxHp: 12,
      constitution: 14,
      ...change,
    });
    findParty.mockResolvedValue({
      id: 'scout-party',
      name: 'Scouts',
      gold: 0,
      characters: [character],
    });
    await request(app.getHttpServer()).get('/api/party').expect(500, { code });
    expect(findParty).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ where: { userId: 'scout-id', campaignRunId: null } }),
    );
  },
);

it('hides database connection details and unexpected errors', async () => {
  const http = request(app.getHttpServer());
  findUser.mockRejectedValueOnce(
    new Prisma.PrismaClientKnownRequestError('Host unreachable', {
      code: 'P1001',
      clientVersion: Prisma.prismaVersion.client,
    }),
  );
  await http.get('/api/party').expect(503, { code: 'DATABASE_UNAVAILABLE' });
  findParty.mockRejectedValue(new Error('Internal query details'));
  await http.get('/api/party').expect(500, { code: 'INTERNAL_SERVER_ERROR' });
});
