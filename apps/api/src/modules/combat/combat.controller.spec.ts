import type { Server } from 'node:http';
import { HttpException, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { configureApp } from '../../configure-app.js';
import { CombatController } from './combat.controller.js';
import { CombatService } from './combat.service.js';

const combatId = 'c320acff-7748-46ae-90b0-fee097eb17e6';
const base = '/api/combats';
const path = `${base}/${combatId}`;
const actions = `${path}/actions`;
const combat = { combatId, version: 0 };
const strike = { type: 'USE_ABILITY', abilityId: 'sword-strike', targetIds: ['e1'] };
const pass = { type: 'END_TURN' };
const invalid = { code: 'INVALID_REQUEST' };
const service = { create: vi.fn(), getActive: vi.fn(), getById: vi.fn(), act: vi.fn() };
let app: INestApplication<Server>;

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    controllers: [CombatController],
    providers: [{ provide: CombatService, useValue: service }],
  }).compile();
  app = fixture.createNestApplication<INestApplication<Server>>();
  configureApp(app);
  await app.init();
});

beforeEach(() => {
  for (const method of Object.values(service)) method.mockReset().mockResolvedValue(combat);
});

afterAll(async () => {
  await app.close();
});

it('creates the server-defined encounter for an empty request or an empty JSON object', async () => {
  const http = request(app.getHttpServer());
  await http.post(base).expect(201, combat);
  await http.post(base).send({}).expect(201, combat);
  expect(service.create.mock.calls).toEqual([[], []]);
});

it('rejects configuration, a non-object body and unparsed payloads before creating anything', async () => {
  const http = request(app.getHttpServer());
  await http.post(base).send({ encounterId: 'other' }).expect(400, invalid);
  await http.post(base).send({ partyId: 'other' }).expect(400, invalid);
  await http.post(base).send([]).expect(400, invalid);
  await http.post(base).type('text').send('not JSON').expect(400, invalid);
  await http.post(base).type('form').send({ userId: 'other' }).expect(400, invalid);
  expect(service.create).not.toHaveBeenCalled();
});

it('reports malformed JSON as INVALID_REQUEST before reaching the service', async () => {
  const http = request(app.getHttpServer());
  await http.post(base).set('Content-Type', 'application/json').send('{').expect(400, invalid);
  await http.post(actions).set('Content-Type', 'application/json').send('{').expect(400, invalid);
  expect(service.create).not.toHaveBeenCalled();
  expect(service.act).not.toHaveBeenCalled();
});

it('reserves the active route and returns an empty 204 when there is no active combat', async () => {
  const http = request(app.getHttpServer());
  service.getActive.mockResolvedValueOnce(null);
  await http.get(`${base}/active`).expect(204, '');
  await http.get(`${base}/active`).expect(200, combat);
  expect(service.getActive).toHaveBeenCalledTimes(2);
  expect(service.getById).not.toHaveBeenCalled();
});

it('accepts a UUID and rejects invalid combat IDs on both parameterized routes', async () => {
  const http = request(app.getHttpServer());
  const error = { code: 'INVALID_COMBAT_ID' };
  await http.get(path).expect(200, combat);
  await http.get(`${base}/unknown`).expect(400, error);
  await http.get(`${base}/%FF`).expect(400, error);
  await http
    .post(`${base}/bad/actions`)
    .send({ expectedVersion: 0, action: pass })
    .expect(400, error);
  expect(service.getById).toHaveBeenCalledExactlyOnceWith(combatId);
  expect(service.act).not.toHaveBeenCalled();
});

it('rejects query parameters on every route instead of selecting another user or party', async () => {
  const http = request(app.getHttpServer());
  await http.post(base).query({ userId: 'other' }).expect(400, invalid);
  await http.get(`${base}/active`).query({ username: 'other' }).expect(400, invalid);
  await http.get(path).query({ partyId: 'other' }).expect(400, invalid);
  await http
    .post(actions)
    .query({ actorId: 'e1' })
    .send({ expectedVersion: 0, action: pass })
    .expect(400, invalid);
  for (const method of Object.values(service)) expect(method).not.toHaveBeenCalled();
});

it.each([strike, { type: 'USE_ABILITY', abilityId: 'arcane-blast', targetIds: [] }, pass])(
  'passes a validated intention %j without assigning an actor',
  async (action) => {
    const body = { expectedVersion: 0, action };
    await request(app.getHttpServer()).post(actions).send(body).expect(200, combat);
    expect(service.act).toHaveBeenCalledExactlyOnceWith(combatId, body);
  },
);

it.each([
  { action: strike },
  { expectedVersion: -1, action: strike },
  { expectedVersion: 1.5, action: strike },
  { expectedVersion: '1', action: strike },
  { expectedVersion: 2_147_483_647, action: strike },
  { expectedVersion: 0, action: pass, userId: 'other' },
  { expectedVersion: 0, action: pass, partyId: 'other' },
  { expectedVersion: 0, action: pass, snapshot: {} },
  { expectedVersion: 0, action: pass, state: {} },
])('rejects an invalid or extended command %j', async (body) => {
  await request(app.getHttpServer()).post(actions).send(body).expect(400, invalid);
  expect(service.act).not.toHaveBeenCalled();
});

it.each([
  { type: 'UNKNOWN' },
  { ...pass, abilityId: 'heal' },
  { ...pass, targetIds: [] },
  { ...strike, actorId: 'p2' },
  { ...strike, damage: 5 },
  { ...strike, currentHp: 10 },
  { ...strike, rolls: [20] },
  { ...strike, resourceCost: null },
  { ...strike, resources: {} },
  { ...strike, abilityId: '' },
  { ...strike, abilityId: 'a'.repeat(101) },
  { ...strike, targetIds: 'e1' },
  { ...strike, targetIds: [' '] },
  { ...strike, targetIds: [1] },
  { ...strike, targetIds: Array.from({ length: 33 }, () => 'e1') },
])('rejects an invalid or manipulated action %j', async (action) => {
  await request(app.getHttpServer())
    .post(actions)
    .send({ expectedVersion: 0, action })
    .expect(400, invalid);
  expect(service.act).not.toHaveBeenCalled();
});

it.each([
  [403, 'DEV_ACCESS_DISABLED'],
  [404, 'COMBAT_NOT_FOUND'],
  [409, 'COMBAT_VERSION_CONFLICT'],
  [422, 'INVALID_TARGET'],
  [500, 'INVALID_COMBAT_SNAPSHOT'],
  [503, 'DATABASE_UNAVAILABLE'],
] as const)('preserves controlled HTTP errors %i %s', async (status, code) => {
  service.act.mockRejectedValueOnce(new HttpException({ code }, status));
  await request(app.getHttpServer())
    .post(actions)
    .send({ expectedVersion: 0, action: pass })
    .expect(status, { code });
});
