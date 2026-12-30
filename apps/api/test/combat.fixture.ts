import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { DiceRoller } from '@rpg/engine';
import request from 'supertest';
import { beforeAll, beforeEach, vi } from 'vitest';
import { configureApp } from '../src/configure-app.js';
import { assertLocalDevelopment } from '../src/database/database-config.js';
import { createPrismaClient } from '../src/database/prisma-client.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { AdventuresModule } from '../src/modules/adventures/adventures.module.js';
import { AdventureRunRepository } from '../src/modules/adventures/adventure-run.repository.js';
import { CombatRepository } from '../src/modules/combat/combat.repository.js';
import { ServerDiceRoller } from '../src/modules/combat/dice-roller.js';
import type { CombatResponseDto } from '../src/modules/combat/dto/combat-response.dto.js';
import { PartyModule } from '../src/modules/party/party.module.js';

export const route = '/api/combats';
export const ownerId = randomUUID();
export const otherId = randomUUID();
export const partyId = randomUUID();
export const classicOwner = { partyId, userId: ownerId };
export const otherPartyId = randomUUID();
export const initiative = [20, 12, 8];
export const firstStrike = [12, 4, 1]; // Cae un goblin y el superviviente falla el ataque.
const apps = new Set<INestApplication<Server>>();
export let db: ReturnType<typeof createPrismaClient>;

beforeAll(() => {
  assertLocalDevelopment();
  db = createPrismaClient();
  return () => db.$disconnect();
});

beforeEach(async () => {
  // Las dos conexiones de la carrera deben poder leer la preparación ya confirmada.
  await db.$transaction([
    db.user.createMany({ data: [ownerId, otherId].map((id) => ({ id, username: id })) }),
    db.party.create({ data: { id: partyId, userId: ownerId, name: 'Test party', gold: 17 } }),
    db.character.create({
      data: {
        partyId,
        name: 'Ada',
        classId: 'fighter',
        isProtagonist: true,
        partySlot: 0,
        strength: 16,
        dexterity: 12,
        constitution: 14,
        intelligence: 10,
        wisdom: 13,
        charisma: 8,
        maxHp: 12,
        experience: 50,
      },
    }),
  ]);
  vi.stubEnv('DEV_USERNAME', ownerId);
  return async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    try {
      await Promise.all([...apps].map((app) => app.close()));
    } finally {
      apps.clear();
      const fixtureIds = { in: [partyId, otherPartyId] };
      await db.$transaction([
        db.adventureReward.deleteMany({ where: { adventureRun: { partyId: fixtureIds } } }),
        db.combat.deleteMany({ where: { adventureRun: { partyId: fixtureIds } } }),
        db.adventureRun.deleteMany({ where: { partyId: fixtureIds } }),
        db.character.deleteMany({ where: { partyId: fixtureIds } }),
        db.party.deleteMany({ where: { id: fixtureIds, userId: { in: [ownerId, otherId] } } }),
        db.campaignRun.deleteMany({ where: { userId: { in: [ownerId, otherId] } } }),
        db.user.deleteMany({ where: { id: { in: [ownerId, otherId] } } }),
      ]);
    }
  };
});

// Alterar solo el INSERT permite superar las validaciones de dominio y probar el VARCHAR(100).
export function failEncounterInsert(index: number, errors: unknown[]) {
  return db.$extends({
    query: {
      combat: {
        async create({ args, query }) {
          if (args.data.encounterIndex !== index) return query(args);
          try {
            return await query({ ...args, data: { ...args.data, encounterId: 'x'.repeat(101) } });
          } catch (error) {
            errors.push(error);
            throw error;
          }
        },
      },
    },
  });
}

// Solo en la prueba de rollback. La segunda sentencia real encuentra cero filas.
export function failRunClosure(counts: number[]) {
  return db.$extends({
    query: {
      combat: {
        async updateMany({ args, query }) {
          const result = await query(args);
          counts.push(result.count);
          return result;
        },
      },
      adventureRun: {
        async updateMany({ args, query }) {
          const result = await query({ ...args, where: { ...args.where, id: randomUUID() } });
          counts.push(result.count);
          return result;
        },
      },
    },
  });
}

export async function start(rolls: number[], client?: typeof db | ReturnType<typeof db.$extends>) {
  const dice: DiceRoller = {
    roll(sides) {
      const value = rolls.shift();
      if (value === undefined) throw new Error(`Unexpected d${sides}`);
      return value;
    },
  };
  const builder = Test.createTestingModule({ imports: [AdventuresModule, PartyModule] })
    .overrideProvider(ServerDiceRoller)
    .useValue(dice);
  if (client) builder.overrideProvider(PrismaService).useValue({ client });
  const fixture = await builder.compile();
  const app = fixture.createNestApplication<INestApplication<Server>>();
  apps.add(app);
  configureApp(app);
  await app.init();
  const http = request(app.getHttpServer());
  return {
    http,
    repository: app.get(CombatRepository),
    adventures: app.get(AdventureRunRepository),
    async create(): Promise<CombatResponseDto> {
      const response = await http.post(route).expect(201);
      return response.body;
    },
    async stop() {
      await app.close();
      apps.delete(app);
    },
  };
}

export function attack(targetId: string, expectedVersion = 0) {
  return {
    expectedVersion,
    action: { type: 'USE_ABILITY', abilityId: 'sword-strike', targetIds: [targetId] },
  };
}

export function stored(id: string) {
  return db.combat.findUniqueOrThrow({ where: { id }, include: { adventureRun: true } });
}

// Ambas peticiones ya leyeron la misma versión antes de dejar pasar la primera escritura.
export function rendezvous() {
  let release: (() => void) | undefined;
  return async () => {
    if (release) return release();
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Missing competing request')), 3000);
      release = () => {
        clearTimeout(timeout);
        resolve();
      };
    });
  };
}
