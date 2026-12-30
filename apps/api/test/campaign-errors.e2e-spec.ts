import type { Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { Prisma } from '../src/generated/prisma/client.js';
import { CurrentUserService } from '../src/modules/users/current-user.service.js';
import { inconsistentCampaign } from '../src/modules/campaigns/campaign-errors.js';

const path = '/api/campaign-runs/' + randomUUID() + '/decisions';
const identity = vi.fn();
let app: INestApplication<Server>;
let http: ReturnType<typeof request>;

beforeAll(async () => {
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PrismaService)
    .useValue({})
    .overrideProvider(CurrentUserService)
    .useValue({ getCurrentUserId: identity })
    .compile();
  app = module.createNestApplication<INestApplication<Server>>();
  configureApp(app);
  await app.init();
  http = request(app.getHttpServer());
});
afterAll(async () => {
  await app?.close();
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it.each([
  {
    reason: 'large JSON',
    encoding: 'identity',
    data: JSON.stringify({ name: 'x'.repeat(102400) }),
  },
  { reason: 'unsupported encoding', encoding: 'unsupported', data: '{}' },
  { reason: 'invalid gzip', encoding: 'gzip', data: '{}' },
])(
  'keeps the transport precedence for $reason before the controller',
  async ({ encoding, data }) => {
    for (const valid of [false, true]) {
      const call = http.post(path).type('json').set('Content-Encoding', encoding);
      if (valid) call.set('Idempotency-Key', randomUUID());
      const res = await call.send(data);
      expect([res.status, res.body]).toEqual([
        400,
        {
          code: valid ? 'INVALID_REQUEST' : 'INVALID_IDEMPOTENCY_KEY',
          message: expect.stringMatching(/\S/),
        },
      ]);
    }
    expect(identity).not.toHaveBeenCalled();
  },
);

it.each([
  '/api/party',
  '/api/health',
  '/api/adventures',
  '/api/combats',
  '/api/adventure-runs',
  '/api/campaigns-extra',
  '/api/campaign-runs-other',
])('preserves parser failures outside campaigns at %s', async (route) => {
  const res = await http.post(route).type('json').set('Content-Encoding', 'unsupported').send('{}');
  expect(res.status).toBe(415);
  expect(res.body).not.toHaveProperty('code');
});

it('distinguishes an unexpected exception from confirmed inconsistency without logging free-form error data', async () => {
  const log = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  const failure = { code: 'CAMPAIGN_STATE_INCONSISTENT', message: expect.stringMatching(/\S/) };
  identity
    .mockImplementationOnce(inconsistentCampaign)
    .mockRejectedValueOnce('private-marker')
    .mockRejectedValueOnce(Object.assign(new Error('private-marker'), { name: 'private-marker' }));
  for (let i = 0; i < 3; i++) {
    const res = await http.get('/api/campaign-runs').expect(500);
    expect(res.body).toEqual(failure);
    expect(JSON.stringify(res.body)).not.toContain('private-marker');
  }
  expect(log).toHaveBeenCalledTimes(3);
  expect(JSON.stringify(log.mock.calls)).not.toContain('private-marker');
  expect(log.mock.calls.map(([detail]) => detail)).toEqual([
    { category: 'CAMPAIGN_STATE_INCONSISTENT' },
    { category: 'UNEXPECTED_ERROR' },
    { category: 'UNEXPECTED_ERROR' },
  ]);
});

it.each(['P1001', 'P1002', 'P1017', 'P2024', 'P2037'])(
  'classifies %s without disclosing driver details',
  async (code) => {
    const log = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
    identity.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('private-marker', {
        code,
        clientVersion: Prisma.prismaVersion.client,
      }),
    );
    const res = await http.get('/api/campaign-runs').expect(503);
    expect(res.body).toEqual({
      code: 'DATABASE_UNAVAILABLE',
      message: expect.stringMatching(/\S/),
    });
    expect(JSON.stringify([log.mock.calls, res.body])).not.toContain('private-marker');
    expect(log).toHaveBeenCalledWith(
      { category: 'DATABASE_UNAVAILABLE', prismaCode: code },
      'CampaignsModule',
    );
  },
);
