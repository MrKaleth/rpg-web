import { createHash, randomUUID } from 'node:crypto';
import { request as rawRequest, type Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request, { type Response } from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { devCharacters } from '../prisma/development-data.js';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { assertLocalDevelopment } from '../src/database/database-config.js';
import { createPrismaClient } from '../src/database/prisma-client.js';
import { Prisma } from '../src/generated/prisma/client.js';
import type { EncounterResponseDto } from '../src/modules/adventures/dto/adventure-response.dto.js';
import type {
  CampaignDetailDto,
  CampaignSummaryDto,
} from '../src/modules/campaigns/campaign-response.dto.js';
import { ServerDiceRoller } from '../src/modules/combat/dice-roller.js';
import type { CombatResponseDto } from '../src/modules/combat/dto/combat-response.dto.js';

const runs = '/api/campaign-runs';
const campaign = { campaignId: 'last-bell', contentVersion: '1.1.0' };
const start = { expectedVersion: 0, choiceId: 'approach-sluice' };
const keyHeader = 'Idempotency-Key';
const rolls: number[] = [];
let owner: string;
let port: number;
let http: ReturnType<typeof request>;
let db: ReturnType<typeof createPrismaClient>;
let app: INestApplication<Server>;

beforeAll(async () => {
  assertLocalDevelopment();
  const target = process.env['POSTGRES_DB'];
  if (!target || target === 'rpg_web') throw new Error('Temporary integration database required');
  db = createPrismaClient();
  const [identity] = await db.$queryRaw<{ database: string; schema: string }[]>`
    SELECT current_database() AS database, current_schema() AS schema
  `;
  expect(identity).toEqual({ database: target, schema: 'public' });
  const fixture = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(ServerDiceRoller)
    .useValue({
      roll() {
        const value = rolls.shift();
        if (value === undefined) throw new Error('Unexpected classic roll');
        return value;
      },
    })
    .compile();
  app = fixture.createNestApplication<INestApplication<Server>>();
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address();
  if (!address || typeof address === 'string') throw new Error('Missing TCP address');
  port = address.port;
  http = request(app.getHttpServer());
});

afterAll(async () => {
  try {
    await app?.close();
  } finally {
    await db?.$disconnect();
  }
});

async function account() {
  const id = randomUUID();
  await db.user.create({ data: { id, username: id } });
  return id;
}

// Cuentas exclusivas de la base desechable. Se retiran junto con ella y sus recibos inmutables.
beforeEach(async () => {
  owner = await account();
  vi.stubEnv('DEV_USERNAME', owner);
  return () => {
    vi.unstubAllEnvs();
    rolls.length = 0;
  };
});

function digest(data: unknown) {
  return createHash('sha256').update(JSON.stringify(data)).digest('hex');
}

function stored(id: string) {
  return db.campaignRun.findUniqueOrThrow({
    where: { id },
    include: {
      decisions: { orderBy: { versionAfter: 'asc' } },
      party: { include: { characters: true, adventureRuns: true } },
    },
  });
}

function creation(classId = 'fighter') {
  return { ...campaign, protagonist: { name: 'Ada', classId } };
}

async function create(classId = 'fighter', key: string = randomUUID()) {
  const result = await http.post(runs).set(keyHeader, key).send(creation(classId)).expect(201);
  const id = z.uuid().parse(result.body.campaignRunId);
  expect(result.body).toStrictEqual({ campaignRunId: id });
  expect(result.headers['location']).toBe(runs + '/' + id);
  return id;
}

function decisionPath(id: string) {
  return runs + '/' + id + '/decisions';
}

function post(id: string, command: object = start, key: string = randomUUID()) {
  return http.post(decisionPath(id)).set(keyHeader, key).send(command);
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

function failure(result: Response, status: number, code: string) {
  expect(result.status).toBe(status);
  expect(result.body).toStrictEqual({ code, message: expect.stringMatching(/\S/) });
}

const classes = ['fighter', 'cleric', 'wizard'] as const;
const openings = {
  fighter: 'El puente aguanta por los travesaños. Hay que pisar donde asoman los clavos.',
  cleric:
    'El toque se parece al de difuntos, salvo por el silencio donde debería sonar la segunda nota.',
  wizard: 'El eco llega un instante antes que el tañido. Ninguna corriente de aire explica eso.',
};

// Oráculo de lectura independiente de los fragmentos y condiciones del catálogo.
const scenes = {
  flood: [
    'La crecida',
    'El río se ha tragado el primer peldaño del puente. Desde la torre vacía llega una campanada. En la orilla, una niña se vuelve al oír su nombre.',
  ],
  sluice: [
    'La esclusa',
    'La barquera cuelga de un cabo bajo la compuerta. A tres pasos está la cuerda de alarma del barrio bajo. El agua arrancará la pasarela en cuanto ceda el último clavo. Solo hay tiempo para tirar de una cuerda.',
  ],
  current: [
    'A contracorriente',
    'La barquera cae de rodillas sobre los tablones. Cuando consigue respirar, pregunta si alguien ha avisado al barrio. La campana de la esclusa sigue quieta.',
  ],
  'low-quarter': [
    'El barrio bajo',
    'La alarma despierta las casas junto al río. Los vigías guían a las familias escaleras arriba. Al volver la vista hacia la pasarela, el cabo de la barquera ya no está.',
  ],
  refuge: [
    'El refugio',
    'En la capilla han tendido mantas sobre los bancos. Antes de cerrar las puertas queda tiempo para escuchar un relato o ayudar en la enfermería.',
  ],
  testimony: [
    'El testimonio',
    'La barquera dibuja con agua una curva bajo la torre. «Es el viejo canal de desagüe. A esta hora aún se puede pasar».',
  ],
  lookouts: [
    'Los vigías',
    'Uno de los vigías extiende un plano sobre el altar. Dos luces recorren el acceso a la torre y se cruzan en el portillo norte a cada campanada.',
  ],
  infirmary: [
    'La enfermería',
    'Una mano sostiene la lámpara mientras otra aprieta el vendaje. Cuando la última camilla queda libre, ya han guardado los mapas.',
  ],
  'refuge-secured': [
    'Refugio asegurado',
    'La tranca encaja. Afuera vuelve a sonar la torre. Esta vez, desde el fondo de la capilla, alguien contesta en voz baja.',
  ],
};

const recaps = {
  'rescue-ferrywoman': 'La barquera fue rescatada de la esclusa. El barrio quedó sin aviso.',
  'sound-alarm':
    'La alarma de la esclusa permitió evacuar el barrio. Se perdió de vista a la barquera.',
  'hear-ferrywoman': 'La barquera reveló un paso bajo la torre por el canal de desagüe.',
  'hear-lookouts': 'Los vigías explicaron la ronda del portillo norte de la torre.',
  'aid-wounded': 'Se atendió a los heridos del refugio mientras se guardaban los mapas.',
};

const stories = [
  {
    id: 'R1',
    route: 'RESCUE',
    heard: true,
    scene: 'testimony',
    second: 'hear-ferrywoman',
    last: 'secure-after-testimony',
    closing:
      'La barquera está a salvo. Ha quedado señalado un paso bajo la torre, pero aún faltan familias del barrio.',
  },
  {
    id: 'R2',
    route: 'RESCUE',
    heard: false,
    scene: 'infirmary',
    second: 'aid-wounded',
    last: 'secure-after-aid',
    closing:
      'La barquera está a salvo y la enfermería puede recibir a más vecinos. Sigue sin conocerse un paso hacia la torre.',
  },
  {
    id: 'A1',
    route: 'ALARM',
    heard: true,
    scene: 'lookouts',
    second: 'hear-lookouts',
    last: 'secure-after-watch',
    closing:
      'Las familias avisadas duermen bajo techo. Se conoce la ronda del portillo norte. De la barquera no hay noticias.',
  },
  {
    id: 'A2',
    route: 'ALARM',
    heard: false,
    scene: 'infirmary',
    second: 'aid-wounded',
    last: 'secure-after-aid',
    closing:
      'Los heridos del barrio han recibido ayuda. Nadie ha estudiado la ronda de la torre y sigue sin haber noticias de la barquera.',
  },
] as const;

const reason = 'Los vigías siguen buscando vecinos en el barrio';
function option(choiceId: string, label: string, blockedReason: string | null = null) {
  return { choiceId, label, enabled: blockedReason === null, blockedReason };
}

function options(rescue: boolean) {
  return {
    flood: [option('approach-sluice', 'Acercarse a la esclusa')],
    sluice: [
      option('rescue-ferrywoman', 'Tirar del cabo de la barquera'),
      option('sound-alarm', 'Tocar la alarma del barrio'),
    ],
    current: [option('escort-ferrywoman', 'Acompañar a la barquera al refugio')],
    'low-quarter': [option('follow-neighbours', 'Seguir a las familias al refugio')],
    refuge: [
      ...(rescue ? [option('hear-ferrywoman', 'Escuchar a la barquera')] : []),
      option('hear-lookouts', 'Escuchar a los vigías', rescue ? reason : null),
      option('aid-wounded', 'Atender a los heridos'),
    ],
    testimony: [option('secure-after-testimony', 'Asegurar la puerta')],
    lookouts: [option('secure-after-watch', 'Asegurar la puerta')],
    infirmary: [option('secure-after-aid', 'Asegurar la puerta')],
    'refuge-secured': [],
  };
}

describe.each(classes)('persisted %s route', (classId) => {
  it.each(stories)(
    '$id reaches the checkpoint and preserves every earlier receipt',
    async (story) => {
      const rescue = story.route === 'RESCUE';
      const nodes = [
        'flood',
        'sluice',
        rescue ? 'current' : 'low-quarter',
        'refuge',
        story.scene,
        'refuge-secured',
      ] as const;
      const steps = [
        'approach-sluice',
        rescue ? 'rescue-ferrywoman' : 'sound-alarm',
        rescue ? 'escort-ferrywoman' : 'follow-neighbours',
        story.second,
        story.last,
      ] as const;
      const refuge = rescue
        ? 'La barquera espera junto al fuego. Los vigías siguen buscando vecinos en el barrio.'
        : 'Los vigías han llegado con el primer grupo de familias. Entre los recién llegados nadie reconoce a la barquera.';
      const choices = options(rescue);
      const recap = [
        { versionAfter: 2, text: recaps[steps[1]] },
        { versionAfter: 4, text: recaps[steps[3]] },
      ];
      const id = await create(classId);
      const first = await stored(id);
      const party = first.party;
      if (!party) throw new Error('Missing campaign group');
      expect(party).toMatchObject({
        gold: 0,
        adventureRuns: [],
        characters: [{ name: 'Ada', classId, experience: 0, level: 1 }],
      });
      const hero = party.characters[0];
      const keys = steps.map(() => randomUUID());
      const receipts: unknown[] = [];
      let lastTimestamp = first.createdAt;

      for (const [version, currentNodeId] of nodes.entries()) {
        const row = await stored(id);
        expect(row.version).toBe(version);
        expect(row.currentNodeId).toBe(currentNodeId);
        expect(row.narrativeState).toStrictEqual({
          schemaVersion: 1,
          variables: {
            'sluice-choice': version < 2 ? 'UNDECIDED' : story.route,
            'heard-report': version >= 4 && story.heard,
          },
        });
        expect(row.userId).toBe(owner);
        expect(row.status).toBe('ACTIVE');
        expect(row.endedAt).toBeNull();
        expect(row.outcome).toBeNull();
        expect(row.party).toStrictEqual(party);
        expect(row.createdAt).toEqual(first.createdAt);
        expect(row.updatedAt).toEqual(lastTimestamp);
        expect(row.decisions.length).toBe(version);

        const [title, opening] = scenes[currentNodeId];
        const paragraphs = [opening];
        if (currentNodeId === 'flood') paragraphs.push(openings[classId]);
        if (currentNodeId === 'refuge') paragraphs.push(refuge);
        if (currentNodeId === 'refuge-secured') paragraphs.push(story.closing);
        const view = await detail(id);
        expect(view).toStrictEqual({
          ...campaign,
          title: 'La última campanada',
          campaignRunId: id,
          createdAt: first.createdAt.toISOString(),
          updatedAt: lastTimestamp.toISOString(),
          status: 'ACTIVE',
          outcome: null,
          endedAt: null,
          version,
          rulesetVersion: 'xp-v1',
          progressionMode: 'XP',
          currentProtagonistId: hero.id,
          party: {
            id: party.id,
            name: 'Grupo de campaña',
            characters: [
              {
                id: hero.id,
                name: 'Ada',
                classId,
                isProtagonist: true,
                partySlot: 0,
                protagonistOrdinal: 1,
                companionId: null,
                level: 1,
                experience: 0,
                maxHp: hero.maxHp,
                attributes: {
                  strength: hero.strength,
                  dexterity: hero.dexterity,
                  constitution: hero.constitution,
                  intelligence: hero.intelligence,
                  wisdom: hero.wisdom,
                  charisma: hero.charisma,
                },
                resourceLimits: classId === 'fighter' ? {} : { spell_slot_1: 2 },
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
          narrative: {
            currentNodeId,
            kind: version === 5 ? 'CHECKPOINT' : 'SCENE',
            title,
            paragraphs,
            choices: choices[currentNodeId],
            recap: recap.filter((item) => item.versionAfter <= version),
          },
        });
        expect(await detail(id)).toStrictEqual(view);
        if (version === 3) {
          const inaccessible = rescue ? 'hear-lookouts' : 'hear-ferrywoman';
          const unknown = await post(id, { expectedVersion: version, choiceId: 'missing' });
          failure(unknown, 422, 'CHOICE_NOT_AVAILABLE');
          for (const choiceId of [inaccessible, 'approach-sluice']) {
            const denied = await post(id, { expectedVersion: version, choiceId });
            expect(denied.status).toBe(422);
            expect(denied.body).toStrictEqual(unknown.body);
          }
        }
        if (version === 5) {
          failure(await post(id), 409, 'CAMPAIGN_VERSION_CONFLICT');
          failure(
            await post(id, { expectedVersion: 5, choiceId: 'missing' }),
            409,
            'NARRATIVE_NOT_AVAILABLE',
          );
          for (const [expectedVersion, choiceId] of steps.entries()) {
            const replay = await post(id, { choiceId, expectedVersion }, keys[expectedVersion])
              .expect('Cache-Control', 'no-store')
              .expect(200);
            expect(replay.body).toStrictEqual(receipts[expectedVersion]);
          }
        }
        expect(digest(await stored(id))).toBe(digest(row));
        if (version === 5) break;

        const choiceId = steps[version];
        const result = await post(id, { expectedVersion: version, choiceId }, keys[version])
          .expect('Cache-Control', 'no-store')
          .expect(200);
        const saved = await db.campaignDecision.findUniqueOrThrow({
          where: { userId_requestKey: { userId: owner, requestKey: keys[version] } },
        });
        expect(saved.campaignRunId).toBe(id);
        expect(saved.contentVersion).toBe('1.1.0');
        expect(saved.fromNodeId).toBe(currentNodeId);
        expect(saved.toNodeId).toBe(nodes[version + 1]);
        expect(saved.choiceId).toBe(choiceId);
        expect(saved.versionBefore).toBe(version);
        expect(saved.versionAfter).toBe(version + 1);
        expect(
          saved.requestFingerprint === digest(['campaign-decision-v1', id, version, choiceId]),
        ).toBe(true);
        expect(saved.createdAt.getTime()).toBeGreaterThanOrEqual(lastTimestamp.getTime());
        lastTimestamp = saved.createdAt;
        expect(result.body).toStrictEqual({
          decisionId: z.uuid().parse(saved.id),
          campaignRunId: id,
          choiceId,
          versionBefore: version,
          versionAfter: version + 1,
          committedAt: lastTimestamp.toISOString(),
        });
        receipts.push(result.body);
      }
      expect(receipts).toHaveLength(5);
    },
    20_000,
  );
});

// Las cabeceras planas de node:http conservan los duplicados y su capitalización.
function sendLines(path: string, command: object, lines: string[]) {
  const data = JSON.stringify(command);
  const headers = [
    'Host',
    '127.0.0.1',
    'Content-Type',
    'application/json',
    'Content-Length',
    String(Buffer.byteLength(data)),
    ...lines,
  ];
  return new Promise<{ status: number | undefined; body: unknown }>((resolve, reject) => {
    const req = rawRequest({ host: '127.0.0.1', port, path, method: 'POST', headers }, (res) => {
      let response = '';
      res.setEncoding('utf8');
      res.on('data', (text: string) => {
        response += text;
      });
      res.on('error', reject);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(response) });
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on('error', reject);
    req.end(data);
  });
}

it('checks separate header lines for both operations and keeps their key namespaces independent', async () => {
  const catalog = await http.get('/api/campaigns').expect('Cache-Control', 'no-store').expect(200);
  expect(catalog.body).toMatchObject([{ ...campaign }]);
  expect(catalog.body[0]).not.toHaveProperty('narrative');
  const key = randomUUID();
  const other = randomUUID();
  async function rejected(path: string, command: object) {
    for (const lines of [
      [],
      [keyHeader, 'invalid'],
      [keyHeader, key, keyHeader, key],
      [keyHeader, key, keyHeader, other],
      [keyHeader, key, 'IDEMPOTENCY-KEY', key],
      [keyHeader, key + ',' + other],
    ]) {
      const result = await sendLines(path, command, lines);
      expect(result.status).toBe(400);
      expect(result.body).toMatchObject({ code: 'INVALID_IDEMPOTENCY_KEY' });
    }
  }

  await rejected(runs, creation());
  expect(await list()).toStrictEqual([]);
  const id = await create('fighter', key);
  const before = digest(await stored(id));
  await rejected(decisionPath(id), start);
  expect(digest(await stored(id))).toBe(before);
  const first = await sendLines(decisionPath(id.toUpperCase()), start, [
    'iDeMpOtEnCy-KeY',
    '  ' + key.toUpperCase() + '  ',
  ]);
  expect(first.status).toBe(200);
  const replay = await post(id, { choiceId: start.choiceId, expectedVersion: 0 }, key)
    .expect('Cache-Control', 'no-store')
    .expect(200);
  expect(replay.body).toStrictEqual(first.body);
  const run = await stored(id);
  expect(run.decisions.length).toBe(1);
  expect(run.creationKey === key && run.decisions[0].requestKey === key).toBe(true);
  expect(run.creationFingerprint !== run.decisions[0].requestFingerprint).toBe(true);
});

it('validates header, route and strict JSON before ownership and never consumes an invalid request', async () => {
  const key = randomUUID();
  const id = await create();
  const before = digest(await stored(id));
  failure(await http.post(decisionPath(id)).type('json').send('{'), 400, 'INVALID_IDEMPOTENCY_KEY');
  failure(
    await http.post(decisionPath(id)).set(keyHeader, key).type('json').send('{'),
    400,
    'INVALID_REQUEST',
  );
  failure(await post('wrong', {}, 'bad'), 400, 'INVALID_IDEMPOTENCY_KEY');
  failure(await post('wrong', start, key), 400, 'INVALID_CAMPAIGN_RUN_ID');
  failure(await http.post(decisionPath(id)).set(keyHeader, key), 400, 'INVALID_REQUEST');
  failure(
    await http
      .post(decisionPath(id) + '?debug=1')
      .set(keyHeader, key)
      .send(start),
    400,
    'INVALID_REQUEST',
  );
  for (const path of ['/api/campaigns', runs, runs + '/' + id]) {
    await http.get(path + '?debug=1').expect(400);
    await http.get(path).send({ debug: true }).expect(400);
  }
  for (const value of [
    {},
    [],
    { expectedVersion: 0 },
    { choiceId: start.choiceId },
    ...[-1, 0.1, '0', false, null, 2147483647, 2147483648].map((expectedVersion) => ({
      ...start,
      expectedVersion,
    })),
    ...[null, 1, '', 'bad id', 'other-', 'UPPER', 'constructor', 'prototype', 'a'.repeat(65)].map(
      (choiceId) => ({ ...start, choiceId }),
    ),
    ...[
      'currentNodeId',
      'toNodeId',
      'classId',
      'partyId',
      'userId',
      'variables',
      'effects',
      'contentVersion',
      'result',
    ].map((field) => ({ ...start, [field]: 'extra' })),
  ])
    failure(await post(id, value, key), 400, 'INVALID_REQUEST');

  failure(
    await post(id, { ...start, expectedVersion: 2147483646 }, key),
    409,
    'CAMPAIGN_VERSION_CONFLICT',
  );
  for (const choiceId of ['a', 'x'.repeat(64)]) {
    failure(await post(id, { ...start, choiceId }, key), 422, 'CHOICE_NOT_AVAILABLE');
  }
  expect(digest(await stored(id))).toBe(before);
  await post(id, start, key).expect(200);
}, 20_000);

it('keeps the original creation replay and rejects a stale decision for a historical edition first', async () => {
  const key = randomUUID();
  const id = await create('fighter', key);
  const historical = { ...creation(), contentVersion: '1.0.0' };
  const creationFingerprint = digest([
    'create-campaign-v1',
    'last-bell',
    '1.0.0',
    'Ada',
    'fighter',
  ]);
  await db.campaignRun.update({
    where: { id, userId: owner },
    data: {
      contentVersion: '1.0.0',
      currentNodeId: null,
      narrativeState: Prisma.DbNull,
      creationFingerprint,
    },
  });
  const before = digest(await stored(id));
  expect((await detail(id)).narrative).toBeNull();
  await http
    .post(runs)
    .set(keyHeader, key)
    .send(historical)
    .expect('Location', runs + '/' + id)
    .expect(200, { campaignRunId: id });
  await http.post(runs).set(keyHeader, randomUUID()).send(historical).expect(409);
  for (const expectedVersion of [0, 1]) {
    failure(await post(id, { ...start, expectedVersion }), 409, 'NARRATIVE_NOT_AVAILABLE');
  }
  expect(digest(await stored(id))).toBe(before);
});

async function closeRun(id: string, status: 'ENDED' | 'SUCCESSION_PENDING', removeHero: boolean) {
  const { updatedAt, party } = await stored(id);
  if (!party) throw new Error('Missing campaign group');
  if (removeHero) {
    await db.character.update({
      where: { id: party.characters[0].id, partyId: party.id },
      data: { isProtagonist: false, partySlot: null },
    });
  }
  await db.campaignRun.update({
    where: { id, userId: owner },
    data: {
      status,
      updatedAt,
      ...(status === 'ENDED' ? { endedAt: updatedAt, outcome: 'closed' } : {}),
    },
  });
}

it.each([
  { status: 'SUCCESSION_PENDING', removeHero: true },
  { status: 'ENDED', removeHero: true },
  { status: 'ENDED', removeHero: false },
] as const)(
  'projects a passive $status reading (remove hero: $removeHero)',
  async ({ status, removeHero }) => {
    const id = await create('wizard');
    await closeRun(id, status, removeHero);
    const before = digest(await stored(id));
    const result = await detail(id);
    expect(result.currentProtagonistId === null).toBe(removeHero);
    expect(result.narrative).toStrictEqual({
      currentNodeId: 'flood',
      kind: 'SCENE',
      title: 'La crecida',
      paragraphs: [scenes.flood[1], ...(removeHero ? [] : [openings.wizard])],
      choices: [],
      recap: [],
    });
    failure(await post(id), 409, 'CAMPAIGN_NOT_ACTIVE');
    expect(digest(await stored(id))).toBe(before);
  },
);

it('replays a valid receipt after closure, ahead of the version and activity checks', async () => {
  const id = await create();
  const key = randomUUID();
  const result = await post(id, start, key).expect(200);
  await post(id, { expectedVersion: 1, choiceId: 'sound-alarm' }).expect(200);
  await post(id, { expectedVersion: 2, choiceId: 'follow-neighbours' }).expect(200);
  await closeRun(id, 'ENDED', true);
  const before = digest(await stored(id));
  const view = await detail(id);
  expect(view.narrative).toMatchObject({
    currentNodeId: 'refuge',
    choices: [],
    recap: [{ versionAfter: 2, text: recaps['sound-alarm'] }],
  });
  await post(id, start, key).expect('Cache-Control', 'no-store').expect(200, result.body);
  failure(await post(id, { ...start, choiceId: 'other' }, key), 409, 'IDEMPOTENCY_KEY_REUSED');
  failure(await post(id), 409, 'CAMPAIGN_VERSION_CONFLICT');
  failure(
    await post(id, { expectedVersion: 3, choiceId: 'aid-wounded' }),
    409,
    'CAMPAIGN_NOT_ACTIVE',
  );
  expect(digest(await stored(id))).toBe(before);
});

it('rejects new decisions on a broken chain before evaluating choices but replays an intact prefix', async () => {
  const id = await create();
  const key = randomUUID();
  const first = await post(id, start, key).expect(200);
  // El par final es alcanzable por separado, pero falta el recibo de v1 a v2.
  await db.campaignRun.update({
    where: { id, userId: owner },
    data: {
      currentNodeId: 'current',
      version: 2,
      narrativeState: {
        schemaVersion: 1,
        variables: { 'sluice-choice': 'RESCUE', 'heard-report': false },
      },
    },
  });
  const before = digest(await stored(id));
  await http.get(runs + '/' + id).expect(500);
  for (const choiceId of ['missing', 'escort-ferrywoman']) {
    failure(await post(id, { expectedVersion: 2, choiceId }), 500, 'CAMPAIGN_STATE_INCONSISTENT');
  }
  await post(id, start, key).expect(200, first.body);
  expect(digest(await stored(id))).toBe(before);
});

async function withClassicAdventure(userId: string) {
  vi.stubEnv('DEV_USERNAME', userId);
  const a = await create();
  const b = await create();
  const partyId = randomUUID();
  await db.party.create({ data: { id: partyId, userId, name: 'Classic' } });
  await db.character.createMany({
    data: devCharacters.map((hero) => ({ ...hero, id: randomUUID(), partyId })),
  });
  const party = await http.get('/api/party').expect(200);
  expect(party.body.id).toBe(partyId);
  rolls.push(20, 15, 12, 8, 7);
  const result = await http
    .post('/api/adventure-runs')
    .send({ adventureId: 'goblin-hideout' })
    .expect(201);
  const { run, combat }: EncounterResponseDto = result.body;
  expect(await db.adventureRun.count({ where: { partyId, id: run.id } })).toBe(1);
  expect(rolls).toEqual([]);
  return { userId, partyId, a, b, run, combat: { ...combat, events: [] } };
}

async function winClassicAdventure(first: CombatResponseDto) {
  async function attack(combat: CombatResponseDto, targetId: string): Promise<CombatResponseDto> {
    const body = {
      expectedVersion: combat.version,
      action: { type: 'USE_ABILITY', abilityId: 'sword-strike', targetIds: [targetId] },
    };
    return (
      await http
        .post('/api/combats/' + combat.combatId + '/actions')
        .send(body)
        .expect(200)
    ).body;
  }
  // Dos críticos por encuentro, con la tirada de iniciativa del jefe entre ambos.
  rolls.push(20, 6, 6, 20, 4, 4, 20, 15, 12, 8, 7, 20, 6, 6, 20, 4, 4);
  const victory = await attack(await attack(first, 'e1'), 'e2');
  const next = await http
    .post('/api/adventure-runs/' + first.adventureRunId + '/continue')
    .send({ expectedLastCombatId: victory.combatId, expectedCombatVersion: victory.version })
    .expect(201);
  const chief: EncounterResponseDto = next.body;
  const end = await attack(await attack(chief.combat, 'e1'), 'e2');
  expect(end.runPhase).toBe('COMPLETED');
  expect(rolls).toEqual([]);
}

it('isolates two runs and an active classic adventure per account, including classic rewards', async () => {
  const first = await withClassicAdventure(owner);
  const second = await withClassicAdventure(await account());
  const key = randomUUID();
  for (const [own, foreign] of [
    [first, second],
    [second, first],
  ]) {
    vi.stubEnv('DEV_USERNAME', own.userId);
    const before = digest(await stored(own.b));
    await post(own.a, start, key).expect(200);
    failure(await post(own.b, start, key), 409, 'IDEMPOTENCY_KEY_REUSED');
    expect(digest(await stored(own.b))).toBe(before);
    failure(await post(foreign.a, {}, key), 400, 'INVALID_REQUEST');
    for (const id of [foreign.a, foreign.b, randomUUID()]) {
      await http.get(runs + '/' + id).expect(404);
      failure(await post(id, start, key), 404, 'CAMPAIGN_RUN_NOT_FOUND');
    }
    await post(own.b).expect(200);
    await post(own.a, { expectedVersion: 1, choiceId: 'rescue-ferrywoman' }).expect(200);
    expect((await detail(own.a)).narrative?.recap).toStrictEqual([
      { versionAfter: 2, text: recaps['rescue-ferrywoman'] },
    ]);
    expect((await detail(own.b)).narrative?.recap).toStrictEqual([]);
    const summaries = await list();
    expect(summaries.map(({ campaignRunId }) => campaignRunId).sort()).toEqual(
      [own.a, own.b].sort(),
    );
    for (const item of summaries) {
      expect(item).not.toHaveProperty('narrative');
      expect(item.version).toBe(item.campaignRunId === own.a ? 2 : 1);
    }
    expect((await http.get('/api/party').expect(200)).body.id).toBe(own.partyId);
    await http.get('/api/adventure-runs/active').expect(200, own.run);
    await http.get('/api/combats/active').expect(200, own.combat);
    await http.get('/api/combats/' + foreign.combat.combatId).expect(404);
    await http.get('/api/adventure-runs/' + foreign.run.id).expect(404);
  }

  const ids = [first.a, first.b, second.a, second.b];
  const narrative = async () => digest(await Promise.all(ids.map(stored)));
  const before = await narrative();
  vi.stubEnv('DEV_USERNAME', first.userId);
  await winClassicAdventure(first.combat);
  const reward = await db.adventureReward.findUniqueOrThrow({
    where: { adventureRunId: first.run.id },
  });
  expect(reward.gold).toBe(25);
  const classic = await http.get('/api/party').expect(200);
  expect(classic.body).toMatchObject({
    id: first.partyId,
    gold: 25,
    characters: devCharacters.map(() => ({ experience: 100 })),
  });
  expect(await narrative()).toBe(before);
  await post(first.b, { expectedVersion: 1, choiceId: 'sound-alarm' }).expect(200);
  expect(
    await db.adventureReward.findUniqueOrThrow({ where: { adventureRunId: first.run.id } }),
  ).toStrictEqual(reward);
  vi.stubEnv('DEV_USERNAME', second.userId);
  await http.get('/api/combats/active').expect(200, second.combat);
  expect((await http.get('/api/party').expect(200)).body.gold).toBe(0);
}, 20_000);
