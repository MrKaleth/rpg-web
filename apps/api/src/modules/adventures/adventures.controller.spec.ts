import type { Server } from 'node:http';
import { ForbiddenException, Logger, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { beforeAll, beforeEach, afterAll, expect, it, vi } from 'vitest';
import { devCharacters } from '../../../prisma/development-data.js';
import { runFixture } from '../../../test/adventure-run.fixture.js';
import { configureApp } from '../../configure-app.js';
import { PrismaService } from '../../database/prisma.service.js';
import { CurrentUserService } from '../users/current-user.service.js';
import { CombatRepository } from '../combat/combat.repository.js';
import { ServerDiceRoller } from '../combat/dice-roller.js';
import { AdventuresModule } from './adventures.module.js';
import { AdventureRunRepository } from './adventure-run.repository.js';

const path = '/api/adventure-runs';
const party = {
  id: 'group',
  characters: devCharacters,
  adventureRuns: [],
  _count: { adventureRuns: 0 },
};
const id = 'c320acff-7748-46ae-90b0-fee097eb17e6';
const decision = {
  expectedLastCombatId: '4de428de-dc12-41af-9015-6d3fc6d7dc7f',
  expectedCombatVersion: 0,
};
const owner = vi.fn<CurrentUserService['getCurrentUserId']>();
const findRun = vi.fn<AdventureRunRepository['findRun']>();
const getParty = vi.fn<CombatRepository['getParty']>();
const create = vi.fn<CombatRepository['create']>();
const roll = vi.fn<ServerDiceRoller['roll']>();
let app: INestApplication<Server>;
let http: ReturnType<typeof request>;
beforeAll(async () => {
  const fixture = await Test.createTestingModule({ imports: [AdventuresModule] })
    .overrideProvider(PrismaService)
    .useValue({})
    .overrideProvider(CurrentUserService)
    .useValue({ getCurrentUserId: owner })
    .overrideProvider(CombatRepository)
    .useValue({ getParty, create })
    .overrideProvider(AdventureRunRepository)
    .useValue({ findRun })
    .overrideProvider(ServerDiceRoller)
    .useValue({ roll })
    .compile();
  app = fixture.createNestApplication<INestApplication<Server>>();
  configureApp(app);
  await app.init();
  http = request(app.getHttpServer());
});
beforeEach(() => {
  vi.resetAllMocks();
  owner.mockResolvedValue('owner');
  findRun.mockResolvedValue(null);
  getParty.mockResolvedValue(party);
});
afterAll(() => app.close());

it('returns only public catalog fields and never resolves combat actions on reads', async () => {
  const response = await http.get('/api/adventures').expect(200);
  expect(response.body).toEqual([
    {
      adventureId: 'training-ground',
      type: 'TRAINING',
      name: 'Campo de entrenamiento',
      description: expect.any(String),
      rewardPreview: null,
      totalEncounters: 1,
    },
    {
      adventureId: 'goblin-hideout',
      type: 'ADVENTURE',
      name: 'La guarida de los goblins',
      description: expect.any(String),
      rewardPreview: { gold: 25, xpPerCharacter: 100 },
      totalEncounters: 2,
    },
  ]);
  await http.get(path + '/active').expect(204, '');
  expect(findRun).toHaveBeenCalledExactlyOnceWith('owner');
  expect(roll).not.toHaveBeenCalled();
});
it('respects disabled access and rejects unknown adventures before simulation', async () => {
  owner.mockRejectedValueOnce(new ForbiddenException({ code: 'DEV_ACCESS_DISABLED' }));
  await http.get('/api/adventures').expect(403, { code: 'DEV_ACCESS_DISABLED' });
  await http
    .post(path)
    .send({ adventureId: 'missing' })
    .expect(404, { code: 'ADVENTURE_NOT_FOUND' });
  expect(roll).not.toHaveBeenCalled();
});
it('requires a single valid adventureId in a JSON object and rejects query parameters', async () => {
  for (const data of [
    {},
    { adventureId: ' ' },
    { adventureId: 'goblin-hideout', rewards: { gold: 500 } },
    { adventureId: 'goblin-hideout', partyId: id },
    { adventureId: 'goblin-hideout', contentVersion: '1.0.0' },
    [],
  ])
    await http.post(path).send(data).expect(400, { code: 'INVALID_REQUEST' });
  await http.post(path).type('json').send('{').expect(400, { code: 'INVALID_REQUEST' });
  await http.post(path).type('text').send('training-ground').expect(400);
  await http.get('/api/adventures').query({ user: id }).expect(400);
  await http
    .get(path + '/active')
    .query({ partyId: id })
    .expect(400);
  await http.get(path + '/%FF').expect(400);
  await http.get(path + '/bad').expect(400);
  expect(owner).not.toHaveBeenCalled();
});
it.each(['continue', 'abandon'])(
  'validates %s before looking up the owner or version',
  async (op) => {
    const url = path + '/' + id + '/' + op;
    for (const data of [
      {},
      { ...decision, expectedLastCombatId: 'bad' },
      { ...decision, encounterIndex: 1 },
      { ...decision, grantedRewards: { gold: 500 } },
      { ...decision, xp: 1 },
      { ...decision, userId: id },
      ...[null, -1, 1.5, '1', 2147483648].map((expectedCombatVersion) => ({
        ...decision,
        expectedCombatVersion,
      })),
    ]) {
      await http.post(url).send(data).expect(400, { code: 'INVALID_REQUEST' });
    }
    await http
      .post(path + '/bad/' + op)
      .send(decision)
      .expect(400);
    expect(owner).not.toHaveBeenCalled();
    await http.post(url).send(decision).expect(404, { code: 'ADVENTURE_RUN_NOT_FOUND' });
    expect(findRun).toHaveBeenCalledExactlyOnceWith('owner', id);
    expect(roll).not.toHaveBeenCalled();
  },
);
it('returns a neutral 404 for attempts outside the authenticated scope', async () => {
  await http.get(path + '/' + id).expect(404, { code: 'ADVENTURE_RUN_NOT_FOUND' });
  expect(findRun).toHaveBeenCalledExactlyOnceWith('owner', id);
});
it('refuses to roll for an empty party or when another run is active', async () => {
  getParty.mockResolvedValueOnce({ ...party, characters: [] });
  await http
    .post(path)
    .send({ adventureId: 'goblin-hideout' })
    .expect(422, { code: 'PARTY_NOT_READY' });
  getParty.mockResolvedValueOnce({
    ...party,
    _count: { adventureRuns: 1 },
    adventureRuns: [runFixture('ACTIVE', 'ACTIVE')],
  });
  await http
    .post(path)
    .send({ adventureId: 'training-ground' })
    .expect(409, { code: 'ACTIVE_ADVENTURE_EXISTS' });
  expect(roll).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});

it('rejects a training victory still marked active on both start routes', async ({
  onTestFinished,
}) => {
  const log = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  onTestFinished(() => log.mockRestore());
  const run = { ...runFixture('ACTIVE', 'VICTORY'), adventureId: 'training-ground' };
  const before = structuredClone(run);
  getParty.mockResolvedValue({ ...party, _count: { adventureRuns: 1 }, adventureRuns: [run] });
  const error = { code: 'INVALID_COMBAT_SNAPSHOT' };
  await http.post(path).send({ adventureId: 'goblin-hideout' }).expect(500, error);
  await http.post('/api/combats').expect(500, error);
  expect(run).toEqual(before);
  expect(roll).not.toHaveBeenCalled();
  expect(create).not.toHaveBeenCalled();
});

it('confirms a defeat in the opening before exposing the first combat and its events', async () => {
  getParty.mockResolvedValue({ ...party, characters: [devCharacters[0]] });
  const rolls = [1, 20, 19, 20, 6, 6];
  roll.mockImplementation(() => rolls.shift() ?? 0);
  create.mockImplementation(async (input) => ({
    id,
    adventureId: input.adventureId,
    contentVersion: input.contentVersion,
    status: input.runStatus,
    startedAt: new Date(0),
    finishedAt: new Date(500),
    reward: null,
    partyId: input.partyId,
    party: { characters: [{ id: devCharacters[0].id }] },
    combats: [
      {
        id: decision.expectedLastCombatId,
        status: input.status,
        encounterIndex: 0,
        version: 0,
        encounterId: input.encounterId,
        snapshot: input.snapshot,
      },
    ],
  }));
  const result = await http.post(path).send({ adventureId: 'goblin-hideout' }).expect(201);
  expect(result.body).toMatchObject({
    run: {
      id,
      status: 'FAILED',
      runPhase: 'FAILED',
      completedEncounters: 0,
      activeCombatId: null,
      operations: ['VIEW_RESULT'],
    },
    combat: {
      status: 'DEFEAT',
      runPhase: 'FAILED',
      version: 0,
      availableActions: [],
      events: expect.arrayContaining([{ type: 'COMBAT_ENDED', outcome: 'DEFEAT' }]),
    },
  });
  expect(rolls).toEqual([]);
});
