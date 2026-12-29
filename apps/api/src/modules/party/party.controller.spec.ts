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
    $transaction: (read: (tx: unknown) => unknown) => read({ party: { findUnique: findParty } }),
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
    .query({ userId: 'other', username: 'other', partyId: 'other' })
    .set('X-User-Id', 'other')
    .expect('Cache-Control', 'no-store')
    .expect(200, party);
  await http.get('/api/party/other').expect(404);
  expect(findUser).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ where: { username: 'scout' } }),
  );
  expect(findParty).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ where: { userId: 'scout-id' } }),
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
