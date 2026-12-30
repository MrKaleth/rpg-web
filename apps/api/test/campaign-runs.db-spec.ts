import { createHash, randomUUID } from 'node:crypto';
import { request as rawRequest, type Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { devCharacters } from '../prisma/development-data.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { assertLocalDevelopment } from '../src/database/database-config.js';
import { createPrismaClient } from '../src/database/prisma-client.js';
import type {
  CampaignDetailDto,
  CampaignSummaryDto,
} from '../src/modules/campaigns/campaign-response.dto.js';
import { ContentService } from '../src/modules/content/content.service.js';

const catalog = '/api/campaigns';
const runs = '/api/campaign-runs';
const ownerId = randomUUID();
const otherId = randomUUID();
const userId = { in: [ownerId, otherId] };
const missing = failure('CAMPAIGN_RUN_NOT_FOUND');
const inconsistent = failure('CAMPAIGN_STATE_INCONSISTENT');
const campaign = { campaignId: 'last-bell', contentVersion: '1.1.0' };
const title = 'La última campanada';
const profile = { rulesetVersion: 'xp-v1', progressionMode: 'XP' };
let http: ReturnType<typeof request>;
let port: number;
let db: ReturnType<typeof createPrismaClient>;
let content: ContentService;

beforeAll(async () => {
  assertLocalDevelopment();
  const fixture = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = fixture.createNestApplication<INestApplication<Server>>();
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address();
  if (!address || typeof address === 'string') throw new Error('Missing TCP address');
  port = address.port;
  http = request(app.getHttpServer());
  content = app.get(ContentService);
  db = createPrismaClient();
  return async () => {
    try {
      await app.close();
    } finally {
      await db.$disconnect();
    }
  };
});

beforeEach(async () => {
  await db.user.createMany({ data: userId.in.map((id) => ({ id, username: id })) });
  vi.stubEnv('DEV_USERNAME', ownerId);
  return async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await db.$transaction([
      db.character.deleteMany({ where: { party: { userId } } }),
      db.party.deleteMany({ where: { userId } }),
      db.campaignRun.deleteMany({ where: { userId } }),
      db.user.deleteMany({ where: { id: userId } }),
    ]);
  };
});

function digest(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function failure(code: string) {
  return ({ body }: Response) => {
    expect(body).toStrictEqual({ code, message: expect.stringMatching(/\S/) });
  };
}

// La segunda conexión comprueba todas las columnas sin imprimir claves en un diff de Vitest.
async function state() {
  const orderBy = { id: 'asc' } as const;
  return digest(
    await db.user.findMany({
      where: { id: userId },
      orderBy,
      include: {
        campaignRuns: { orderBy, include: { decisions: { orderBy } } },
        parties: { orderBy, include: { characters: { orderBy } } },
      },
    }),
  );
}

function command(name = 'Dario', classId = 'fighter') {
  return { ...campaign, protagonist: { name, classId } };
}

function post(key: string, body: object = command()) {
  return http.post(runs).set('Idempotency-Key', key).send(body);
}

// El array de pares evita que el cliente fusione las líneas antes de enviarlas.
function postLines(lines: string[]) {
  const headers = ['Host', '127.0.0.1', 'Content-Type', 'application/json', ...lines];
  return new Promise<number | undefined>((resolve, reject) => {
    const req = rawRequest(
      { host: '127.0.0.1', port, path: runs, method: 'POST', headers },
      (res) => {
        res.on('error', reject);
        res.on('end', () => resolve(res.statusCode));
        res.resume();
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify(command()));
  });
}

async function create(key: string = randomUUID(), body: object = command()): Promise<string> {
  const result = await post(key, body).expect(201);
  const campaignRunId = z.uuid().parse(result.body.campaignRunId);
  expect(result.body).toEqual({ campaignRunId });
  expect(result.headers['location']).toBe(runs + '/' + campaignRunId);
  return campaignRunId;
}

function replay(key: string, campaignRunId: string, body: object = command()) {
  return post(key, body)
    .expect('Location', runs + '/' + campaignRunId)
    .expect(200, { campaignRunId });
}

async function detail(id: string): Promise<CampaignDetailDto> {
  return (
    await http
      .get(runs + '/' + id)
      .expect('Cache-Control', 'no-store')
      .expect(200)
  ).body;
}

async function list(): Promise<CampaignSummaryDto[]> {
  return (await http.get(runs).expect('Cache-Control', 'no-store').expect(200)).body;
}

function stats(hero: (typeof devCharacters)[number]) {
  const { strength, dexterity, constitution, intelligence, wisdom, charisma } = hero;
  return {
    classId: hero.classId,
    attributes: { strength, dexterity, constitution, intelligence, wisdom, charisma },
    resourceLimits: hero.classId === 'fighter' ? {} : { spell_slot_1: 2 },
    maxHp: hero.maxHp,
  };
}

it('serves the three seed profiles and an empty collection without initializing a party', async () => {
  const before = await state();
  const { body } = await http.get(catalog).expect('Cache-Control', 'no-store').expect(200);
  expect(body).toEqual([
    {
      ...campaign,
      title,
      ...profile,
      description: expect.stringMatching(/\S/),
      initialLevel: 1,
      levelCap: 2,
      maxSuccessions: 1,
      classes: devCharacters.map((hero, index) => ({
        ...stats(hero),
        name: ['Guerrero', 'Clérigo', 'Mago'][index],
        description: expect.stringMatching(/\S/),
      })),
    },
  ]);
  expect(await list()).toEqual([]);
  expect(await state()).toBe(before);
});

it.each(devCharacters)(
  'persists and exposes one new $classId protagonist in slot zero',
  async (reference) => {
    const { name, classId } = reference;
    const campaignRunId = await create(randomUUID(), command(name, classId));
    const run = await db.campaignRun.findUniqueOrThrow({
      where: { id: campaignRunId },
      select: {
        userId: true,
        createdAt: true,
        updatedAt: true,
        currentNodeId: true,
        narrativeState: true,
        decisions: true,
        party: { include: { characters: true } },
      },
    });
    expect(run.userId).toBe(ownerId);
    expect(run.updatedAt).toEqual(run.createdAt);
    expect(run.currentNodeId).toBe('flood');
    expect(run.narrativeState).toStrictEqual({
      schemaVersion: 1,
      variables: { 'sluice-choice': 'UNDECIDED', 'heard-report': false },
    });
    expect(run.decisions).toStrictEqual([]);
    const { party } = run;
    if (!party) throw new Error('Missing campaign party');
    expect(party).toMatchObject({
      name: 'Grupo de campaña',
      userId: ownerId,
      campaignRunId,
      gold: 0,
    });
    expect(party.characters).toHaveLength(1);
    const id = z.uuid().parse(party.characters[0].id);
    expect(id).not.toBe(reference.id);
    const protagonist = { id, name, classId, level: 1 };
    const header = {
      campaignRunId,
      ...campaign,
      title,
      status: 'ACTIVE',
      outcome: null,
      version: 0,
      createdAt: run.createdAt.toISOString(),
      updatedAt: run.updatedAt.toISOString(),
      endedAt: null,
    };
    const before = await state();
    expect(await list()).toEqual([{ ...header, protagonist }]);
    const openings: Record<string, string> = {
      fighter: 'El puente aguanta por los travesaños. Hay que pisar donde asoman los clavos.',
      cleric:
        'El toque se parece al de difuntos, salvo por el silencio donde debería sonar la segunda nota.',
      wizard:
        'El eco llega un instante antes que el tañido. Ninguna corriente de aire explica eso.',
    };
    expect(await detail(campaignRunId)).toEqual({
      ...header,
      ...profile,
      currentProtagonistId: id,
      narrative: {
        currentNodeId: 'flood',
        kind: 'SCENE',
        title: 'La crecida',
        paragraphs: [
          'El río se ha tragado el primer peldaño del puente. Desde la torre vacía llega una campanada. En la orilla, una niña se vuelve al oír su nombre.',
          openings[classId],
        ],
        choices: [
          {
            choiceId: 'approach-sluice',
            label: 'Acercarse a la esclusa',
            enabled: true,
            blockedReason: null,
          },
        ],
        recap: [],
      },
      party: {
        id: party.id,
        name: party.name,
        characters: [
          {
            ...protagonist,
            ...stats(reference),
            experience: 0,
            companionId: null,
            isProtagonist: true,
            protagonistOrdinal: 1,
            partySlot: 0,
            progression: {
              levelCap: 2,
              isAtLevelCap: false,
              currentLevelExperience: 0,
              nextLevelExperience: 300,
              experienceToNextLevel: 300,
            },
          },
        ],
      },
    });
    expect(await state()).toBe(before);
  },
);

it('isolates identical runs A/B from classic play and C even with a shared key across users', async () => {
  const partyId = randomUUID();
  await db.party.create({ data: { id: partyId, userId: ownerId, name: 'Classic', gold: 17 } });
  await db.character.create({ data: { ...devCharacters[0], id: randomUUID(), partyId } });
  const classic = (await http.get('/api/party').expect(200)).body;
  const key = randomUUID();
  const a = await create(key);
  const b = await create();
  const first = await detail(a);
  const second = await detail(b);
  expect(first.party.id).not.toBe(second.party.id);
  expect(first.currentProtagonistId).not.toBe(second.currentProtagonistId);
  await db.character.update({
    where: { id: first.party.characters[0].id },
    data: { level: 2, experience: 300, maxHp: 20 },
  });
  expect((await detail(a)).party.characters[0].level).toBe(2);

  vi.stubEnv('DEV_USERNAME', otherId);
  const c = await create(key);
  await replay(key, c);
  const third = await detail(c);
  expect(new Set([a, b, c]).size).toBe(3);
  expect((await list()).map((item) => item.campaignRunId)).toEqual([c]);
  expect(third.party.characters[0]).toMatchObject({ name: 'Dario', classId: 'fighter', level: 1 });
  for (const id of [a, b, randomUUID()]) {
    await http
      .get(runs + '/' + id)
      .set('X-User-Id', ownerId)
      .expect(404)
      .expect(missing);
  }
  await http.get('/api/party').expect(404, { code: 'PARTY_NOT_FOUND' });

  vi.stubEnv('DEV_USERNAME', ownerId);
  const before = await state();
  await replay(key, a);
  expect((await list()).map((item) => item.campaignRunId).sort()).toEqual([a, b].sort());
  await http
    .get(runs + '/' + c)
    .expect(404)
    .expect(missing);
  expect(await detail(b)).toEqual(second);
  await http.get('/api/party').expect(200, classic);
  await http.get('/api/adventure-runs/active').expect(204);
  await http.get('/api/combats/active').expect(204);
  expect(await state()).toBe(before);
});

it('orders by creation date descending, then by UUID descending for tied dates', async () => {
  const a = await create();
  const b = await create();
  const older = await create();
  await db.campaignRun.updateMany({
    where: { id: { in: [a, b] } },
    data: { createdAt: new Date('2020-01-02'), updatedAt: new Date('2020-01-02') },
  });
  await db.campaignRun.update({
    where: { id: older },
    data: { createdAt: new Date('2020-01-01'), updatedAt: new Date('2020-01-01') },
  });
  expect((await list()).map((run) => run.campaignRunId)).toEqual([
    ...[a, b].sort().reverse(),
    older,
  ]);
});

it('replays the normalized intention without touching either timestamp, version or characters', async () => {
  const key = randomUUID();
  const id = await create(
    '  ' + key.toUpperCase() + '  ',
    command('  E\u0301loïse\u00a0  du\u2002Pont '),
  );
  const name = 'Éloïse du Pont';
  const saved = await db.campaignRun.findUniqueOrThrow({
    where: { userId_creationKey: { userId: ownerId, creationKey: key } },
    select: { id: true, creationFingerprint: true },
  });
  expect(saved).toEqual({
    id,
    creationFingerprint: digest(['create-campaign-v1', 'last-bell', '1.1.0', name, 'fighter']),
  });
  expect((await detail(id)).party.characters[0].name).toBe(name);
  const before = await state();
  await replay(key, id, {
    protagonist: { classId: 'fighter', name },
    contentVersion: '1.1.0',
    campaignId: 'last-bell',
  });
  for (const body of [
    command('Éloïse du pont'),
    command(name, 'wizard'),
    { ...command(name), contentVersion: '2.0.0' },
    { ...command(name), campaignId: 'missing-campaign' },
  ]) {
    await post(key, body).expect(409).expect(failure('IDEMPOTENCY_KEY_REUSED'));
  }
  expect(await state()).toBe(before);
});

it('resolves committed keys and historical reads before applying new creation restrictions', async () => {
  const key = randomUUID();
  const next = randomUUID();
  const id = await create(key);
  const original = await detail(id);
  const before = await state();
  const definition = content.campaign(campaign.campaignId);
  const available = vi
    .spyOn(content, 'campaign')
    .mockReturnValue({ ...definition, classes: ['cleric'] });
  await replay(key, id);
  expect(available).not.toHaveBeenCalled();
  await post(next, command('Dario', 'warrior')).expect(400).expect(failure('INVALID_REQUEST'));
  expect(available).not.toHaveBeenCalled();
  await post(next).expect(422).expect(failure('CLASS_NOT_AVAILABLE'));
  expect(available).toHaveBeenCalledWith(campaign.campaignId);
  available
    .mockClear()
    .mockReturnValue({ ...definition, contentVersion: '2.0.0', title: 'Otro título' });
  await replay(key, id);
  expect(await detail(id)).toEqual(original);
  expect((await list())[0]).toMatchObject({ title, ...campaign });
  expect(available).not.toHaveBeenCalled();
  await post(next).expect(409).expect(failure('CAMPAIGN_CONTENT_CHANGED'));
  available.mockRestore();
  await post(next, { ...command(), contentVersion: '1.0.0' })
    .expect(409)
    .expect(failure('CAMPAIGN_CONTENT_CHANGED'));
  await post(next, { ...command(), campaignId: 'missing' })
    .expect(404)
    .expect(failure('CAMPAIGN_NOT_FOUND'));
  expect(await state()).toBe(before);
  expect(await create(next)).not.toBe(id);
});

it('rejects separate duplicate HTTP lines before consuming a creation key', async () => {
  const before = await state();
  const key = randomUUID();
  const header = 'Idempotency-Key';
  for (const lines of [
    [],
    [header, key, header, key],
    [header, key, header, randomUUID()],
    [header, key, 'IDEMPOTENCY-key', key],
    [header, key + ', ' + key],
  ]) {
    expect(await postLines(lines)).toBe(400);
    expect(await state()).toBe(before);
  }
  expect(await postLines([header, key])).toBe(201);
  expect(await postLines([header, key.toUpperCase()])).toBe(200);
  expect(await list()).toHaveLength(1);
});

it('rejects malformed transport and extra fields without consuming the key', async () => {
  const before = await state();
  const key = randomUUID();
  const invalid = failure('INVALID_REQUEST');
  const invalidKey = failure('INVALID_IDEMPOTENCY_KEY');
  await http
    .get(runs + '/bad-id')
    .expect(400)
    .expect(failure('INVALID_CAMPAIGN_RUN_ID'));
  await http.get(runs).query({ userId: otherId }).expect(400).expect(invalid);
  await http.post(runs).send(command()).expect(400).expect(invalidKey);
  for (const header of ['', 'not-a-uuid', key + ', ' + key]) {
    await post(header).expect(400).expect(invalidKey);
  }
  for (const body of [
    {},
    command('X'),
    command('A\tB'),
    command('Dario', 'FIGHTER'),
    { ...command(), userId: otherId },
    { ...command(), progressionMode: 'XP' },
    { ...command(), protagonist: { ...command().protagonist, level: 2 } },
    { ...command(), protagonist: { ...command().protagonist, classId: null } },
    { ...command(), contentVersion: '1' },
  ]) {
    await post(key, body).expect(400).expect(invalid);
  }
  expect(await state()).toBe(before);
  await create(key);
});

it('requires the server-side development identity on all five endpoints', async () => {
  const before = await state();
  vi.stubEnv('NODE_ENV', 'production');
  const disabled = failure('DEV_ACCESS_DISABLED');
  for (const path of [catalog, runs, runs + '/' + randomUUID()]) {
    await http.get(path).expect(403).expect(disabled);
  }
  await post(randomUUID()).expect(403).expect(disabled);
  await http
    .post(runs + '/' + randomUUID() + '/decisions')
    .set('Idempotency-Key', randomUUID())
    .send({ expectedVersion: 0, choiceId: 'approach-sluice' })
    .expect(403)
    .expect(disabled);
  expect(await state()).toBe(before);
});

async function expectBroken(id: string) {
  const before = await state();
  await http
    .get(runs + '/' + id)
    .expect(500)
    .expect(inconsistent);
  await http.get(runs).expect(500).expect(inconsistent);
  vi.stubEnv('DEV_USERNAME', otherId);
  await http
    .get(runs + '/' + id)
    .expect(404)
    .expect(missing);
  expect(await list()).toEqual([]);
  vi.stubEnv('DEV_USERNAME', ownerId);
  expect(await state()).toBe(before);
}

it.each([
  { contentVersion: '9.0.0' },
  { rulesetVersion: 'xp-v99' },
  { status: 'SUCCESSION_PENDING' as const },
])('reports inconsistent saved metadata %o only to the owner', async (data) => {
  const id = await create();
  await db.campaignRun.update({ where: { id }, data });
  await expectBroken(id);
});

it('rejects an invalid character class in both projections', async () => {
  const id = await create();
  const { party } = await detail(id);
  await db.character.update({
    where: { id: party.characters[0].id },
    data: { classId: 'unknown' },
  });
  await expectBroken(id);
});

it('rejects a missing ordinal, a missing active protagonist and a missing party without repairs', async () => {
  const id = await create();
  const { party } = await detail(id);
  const where = { id: party.characters[0].id };
  await db.character.update({ where, data: { protagonistOrdinal: null } });
  await expectBroken(id);
  await db.character.delete({ where });
  await expectBroken(id);
  await db.party.delete({ where: { id: party.id } });
  await expectBroken(id);
});

it('supports a pending succession with no survivors and keeps past protagonists out of reserves', async () => {
  const id = await create();
  const { party, updatedAt } = await detail(id);
  const predecessorId = party.characters[0].id;
  await db.character.update({
    where: { id: predecessorId },
    data: { isProtagonist: false, partySlot: null },
  });
  // La simulación de sucesión no representa una decisión y conserva la revisión inicial.
  await db.campaignRun.update({ where: { id }, data: { status: 'SUCCESSION_PENDING', updatedAt } });
  const pending = await state();
  expect(await list()).toMatchObject([{ status: 'SUCCESSION_PENDING', protagonist: null }]);
  expect(await detail(id)).toMatchObject({
    currentProtagonistId: null,
    party: { characters: [] },
    narrative: { currentNodeId: 'flood', choices: [] },
  });
  expect(await state()).toBe(pending);

  const partyId = party.id;
  const successorId = randomUUID();
  const companionId = randomUUID();
  await db.character.createMany({
    data: [
      { ...devCharacters[0], id: successorId, partyId, name: 'Aina', protagonistOrdinal: 2 },
      { ...devCharacters[1], id: companionId, partyId, partySlot: null },
    ],
  });
  await db.campaignRun.update({ where: { id }, data: { status: 'ACTIVE', updatedAt } });
  const active = await state();
  expect(await list()).toMatchObject([{ protagonist: { id: successorId, name: 'Aina' } }]);
  const current = await detail(id);
  expect(current.currentProtagonistId).toBe(successorId);
  expect(current.party.characters).toMatchObject([
    { id: successorId, isProtagonist: true, protagonistOrdinal: 2, partySlot: 0 },
    {
      id: companionId,
      companionId: 'lyra',
      isProtagonist: false,
      protagonistOrdinal: null,
      partySlot: null,
    },
  ]);
  expect(await state()).toBe(active);
  expect(await db.character.findUniqueOrThrow({ where: { id: predecessorId } })).toMatchObject({
    isProtagonist: false,
    protagonistOrdinal: 1,
    partySlot: null,
  });
});
