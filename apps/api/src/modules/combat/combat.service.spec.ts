import { ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { combatSnapshotSchema } from '@rpg/engine';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { devCharacters } from '../../../prisma/development-data.js';
import { runFixture } from '../../../test/adventure-run.fixture.js';
import { Prisma } from '../../generated/prisma/client.js';
import { ContentService } from '../content/content.service.js';
import { CurrentUserService } from '../users/current-user.service.js';
import type { RunRecord } from '../adventures/adventure-run.repository.js';
import { CombatRepository } from './combat.repository.js';
import { CombatService } from './combat.service.js';
import { CombatantFactory } from './combatant.factory.js';
import { ServerDiceRoller } from './dice-roller.js';

const party = {
  id: 'group',
  characters: devCharacters,
  adventureRuns: [],
  _count: { adventureRuns: 2 },
};
const ids = { combatId: 'combat', adventureRunId: 'run', version: 0 };
const pass = { expectedVersion: 0, action: { type: 'END_TURN' } } as const;

function failure(status: number, code: string) {
  return { status, response: { code } };
}

async function setup(...rolls: number[]) {
  const repository = {
    getParty: vi.fn<CombatRepository['getParty']>().mockResolvedValue(party),
    create: vi.fn<CombatRepository['create']>().mockImplementation(async (input) => ({
      id: ids.adventureRunId,
      startedAt: new Date(0),
      adventureId: input.adventureId,
      contentVersion: input.contentVersion,
      status: input.runStatus,
      finishedAt: input.runStatus === 'ACTIVE' ? null : new Date(0),
      reward: null,
      partyId: input.partyId,
      party: { characters: devCharacters.map(({ id, classId }) => ({ id, classId })) },
      combats: [
        {
          id: ids.combatId,
          version: 0,
          encounterIndex: 0,
          encounterId: input.encounterId,
          snapshot: input.snapshot,
          status: input.status,
        },
      ],
    })),
    find: vi.fn<CombatRepository['find']>().mockResolvedValue(null),
    save: vi.fn<CombatRepository['save']>().mockResolvedValue(undefined),
  };
  const getCurrentUserId = vi.fn().mockResolvedValue('owner');
  const roll = vi.fn((sides: number) => {
    const value = rolls.shift();
    if (value === undefined) throw new Error(`Unexpected d${sides}`);
    return value;
  });
  const fixture = await Test.createTestingModule({
    providers: [
      CombatService,
      ContentService,
      CombatantFactory,
      { provide: CurrentUserService, useValue: { getCurrentUserId } },
      { provide: CombatRepository, useValue: repository },
      { provide: ServerDiceRoller, useValue: { roll } },
    ],
  }).compile();
  const service = fixture.get(CombatService);
  async function begin() {
    const created = await service.create();
    const [input] = repository.create.mock.calls[0];
    const run: RunRecord = await repository.create.mock.results[0].value;
    const record = run.combats[0];
    repository.find.mockResolvedValue(run);
    return { record, run, created, input };
  }
  return { service, repository, roll, getCurrentUserId, begin };
}

beforeEach(() => {
  vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

it('persists one stable turn with initiatives, two early enemies and the first player', async () => {
  const { begin, repository, roll, service } = await setup(12, 9, 6, 20, 19, 1, 1);
  const { input, created } = await begin();
  expect(repository.getParty).toHaveBeenCalledExactlyOnceWith('owner');
  expect(input).toMatchObject({
    userId: 'owner',
    partyId: 'group',
    expectedRunCount: 2,
    encounterId: 'goblin-patrol',
    adventureId: 'training-ground',
    contentVersion: '1.0.0',
    status: 'ACTIVE',
    runStatus: 'ACTIVE',
    snapshot: { phase: 'AWAITING_ACTION', initiativeOrder: ['e1', 'e2', 'p1', 'p2', 'p3'] },
  });
  expect(combatSnapshotSchema.safeParse(input.snapshot).success).toBe(true);
  expect(created.events.filter((event) => event.type === 'TURN_STARTED')).toMatchObject([
    { actorId: 'e1' },
    { actorId: 'e2' },
    { actorId: 'p1' },
  ]);
  expect(created.state.activeCombatantId).toBe('p1');
  expect(created.version).toBe(0);
  expect(await service.getActive()).toEqual({ ...created, events: [] });
  expect(await service.getById(ids.combatId)).toEqual({ ...created, events: [] });
  expect(roll).toHaveBeenCalledTimes(7);
  expect(repository.create).toHaveBeenCalledOnce();
  expect(repository.save).not.toHaveBeenCalled();
});

it.each([
  { group: null, status: 404, code: 'PARTY_NOT_FOUND' },
  { group: { ...party, characters: [] }, status: 422, code: 'PARTY_NOT_READY' },
  {
    group: { ...party, adventureRuns: [runFixture('ACTIVE', 'VICTORY')] },
    status: 409,
    code: 'ACTIVE_ADVENTURE_EXISTS',
  },
  {
    group: { ...party, adventureRuns: [runFixture('ACTIVE', 'ACTIVE')] },
    status: 409,
    code: 'ACTIVE_COMBAT_EXISTS',
  },
  {
    group: { ...party, characters: [{ ...devCharacters[0], classId: 'unknown' }] },
    status: 500,
    code: 'CONTENT_NOT_FOUND',
  },
])('blocks creation with $code before any rolls', async ({ group, status, code }) => {
  const { service, repository, roll } = await setup();
  repository.getParty.mockResolvedValue(group);
  const before = structuredClone(group);
  await expect(service.create()).rejects.toMatchObject(failure(status, code));
  expect(group).toEqual(before);
  expect(roll).not.toHaveBeenCalled();
  expect(repository.create).not.toHaveBeenCalled();
  expect(repository.save).not.toHaveBeenCalled();
});

it('limits reads to the current user and conceals absent or unowned combats', async () => {
  const { service, repository, roll } = await setup();
  await expect(service.getActive()).resolves.toBeNull();
  await expect(service.getById('other')).rejects.toMatchObject(failure(404, 'COMBAT_NOT_FOUND'));
  await expect(service.act('other', pass)).rejects.toMatchObject(failure(404, 'COMBAT_NOT_FOUND'));
  expect(repository.find.mock.calls).toEqual([['owner'], ['owner', 'other'], ['owner', 'other']]);
  expect(roll).not.toHaveBeenCalled();
  expect(repository.save).not.toHaveBeenCalled();
});

it('keeps development access errors intact and never loads data after denial', async () => {
  const { service, repository, getCurrentUserId } = await setup();
  getCurrentUserId.mockRejectedValue(new ForbiddenException({ code: 'DEV_ACCESS_DISABLED' }));
  await expect(service.getActive()).rejects.toMatchObject(failure(403, 'DEV_ACCESS_DISABLED'));
  expect(repository.find).not.toHaveBeenCalled();
});

it('uses the active caster, spends one slot and saves victory together with completion', async () => {
  const { service, begin, repository, roll } = await setup(10, 12, 20, 7, 5, 1, 1, 5, 5);
  const { input } = await begin();
  const result = await service.act('combat', {
    expectedVersion: 0,
    action: { type: 'USE_ABILITY', abilityId: 'arcane-blast', targetIds: [] },
  });
  expect(result).toMatchObject({
    version: 1,
    status: 'VICTORY',
    availableActions: [],
    state: {
      phase: 'FINISHED',
      activeCombatantId: null,
      combatants: { p3: { resources: { spell_slot_1: { current: 1 } } } },
    },
  });
  expect(result.events[0]).toMatchObject({
    type: 'ABILITY_USED',
    actorId: 'p3',
    targetIds: ['e1', 'e2'],
  });
  expect(result.events.at(-1)).toEqual({ type: 'COMBAT_ENDED', outcome: 'VICTORY' });
  expect(repository.save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      userId: 'owner',
      expectedVersion: 0,
      combatId: 'combat',
      adventureRunId: 'run',
      runStatus: 'COMPLETED',
      reward: null,
      status: 'VICTORY',
      snapshot: expect.objectContaining({ phase: 'FINISHED' }),
    }),
  );
  expect(input.snapshot.combatants['p3'].resources['spell_slot_1'].current).toBe(2);
  expect(roll).toHaveBeenCalledTimes(9);
});

it('includes the lethal enemy turn in a single accepted decision and fails the run', async () => {
  const { service, repository, begin } = await setup(20, 10, 9, 20, 6, 6);
  repository.getParty.mockResolvedValue({ ...party, characters: [devCharacters[0]] });
  await begin();
  const result = await service.act('combat', pass);
  expect(result.events.map((event) => event.type)).toEqual([
    'TURN_ENDED',
    'TURN_STARTED',
    'ABILITY_USED',
    'ATTACK_ROLLED',
    'DAMAGE_DEALT',
    'COMBATANT_DEFEATED',
    'COMBAT_ENDED',
  ]);
  expect(repository.save).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      status: 'DEFEAT',
      runStatus: 'FAILED',
      expectedVersion: 0,
    }),
  );
});

it.each([
  { abilityId: 'missing', targetIds: [], code: 'UNKNOWN_ABILITY' },
  { abilityId: 'heal', targetIds: ['p1'], code: 'ABILITY_NOT_KNOWN' },
  { abilityId: 'sword-strike', targetIds: ['p2'], code: 'INVALID_TARGET' },
  { abilityId: 'sword-strike', targetIds: ['e1', 'e2'], code: 'INVALID_TARGET_COUNT' },
])(
  'rejects illegal decisions with $code without rolling',
  async ({ abilityId, targetIds, code }) => {
    const { service, begin, repository, roll } = await setup(20, 12, 10, 5, 4);
    await begin();
    await expect(
      service.act('combat', {
        expectedVersion: 0,
        action: { type: 'USE_ABILITY', abilityId, targetIds },
      }),
    ).rejects.toMatchObject(failure(422, code));
    expect(repository.save).not.toHaveBeenCalled();
    expect(roll).toHaveBeenCalledTimes(5);
  },
);

it('refuses to spend a depleted slot in a restored encounter', async () => {
  const { service, begin, repository } = await setup(12, 20, 10, 5, 4);
  const { input } = await begin();
  input.snapshot.combatants['p2'].resources['spell_slot_1'].current = 0;
  await expect(
    service.act('combat', {
      expectedVersion: 0,
      action: { type: 'USE_ABILITY', abilityId: 'heal', targetIds: ['p1'] },
    }),
  ).rejects.toMatchObject(failure(422, 'INSUFFICIENT_RESOURCES'));
  expect(repository.save).not.toHaveBeenCalled();
});

it('detects an obsolete version before parsing corrupt data or making a write', async () => {
  const { service, begin, repository } = await setup(20, 12, 10, 5, 4);
  const { record } = await begin();
  record.snapshot = null;
  await expect(service.act('combat', { ...pass, expectedVersion: 1 })).rejects.toMatchObject(
    failure(409, 'COMBAT_VERSION_CONFLICT'),
  );
  expect(repository.save).not.toHaveBeenCalled();
});

it('does not retry or publish events when the database rejects a competing write', async () => {
  const { service, begin, repository } = await setup(20, 12, 10, 5, 4);
  await begin();
  repository.save.mockRejectedValue(new ConflictException({ code: 'COMBAT_VERSION_CONFLICT' }));
  await expect(service.act('combat', pass)).rejects.toMatchObject(
    failure(409, 'COMBAT_VERSION_CONFLICT'),
  );
  expect(repository.save).toHaveBeenCalledOnce();
});

it.each(['corrupt', 'unsupported', 'content', 'run', 'profile', 'empty'] as const)(
  'preserves a stored combat on %s failure',
  async (problem) => {
    const { service, begin, repository, roll } = await setup(20, 12, 10, 5, 4);
    const { record, run, input } = await begin();
    let code = 'INVALID_COMBAT_SNAPSHOT';
    switch (problem) {
      case 'corrupt':
        record.snapshot = 'not a document';
        break;
      case 'unsupported':
        record.snapshot = { schemaVersion: 2 };
        code = 'UNSUPPORTED_SNAPSHOT_VERSION';
        break;
      case 'content':
        run.contentVersion = 'unknown';
        code = 'CONTENT_VERSION_NOT_FOUND';
        break;
      case 'run':
        run.status = 'COMPLETED';
        break;
      case 'profile':
        input.snapshot.combatants['p1'].abilities = ['bite'];
        break;
      case 'empty':
        input.snapshot.combatants['e1'].abilities = [];
        break;
    }
    const before = structuredClone(record);
    await expect(service.getActive()).rejects.toMatchObject(failure(500, code));
    await expect(service.act('combat', pass)).rejects.toMatchObject(failure(500, code));
    expect(record).toEqual(before);
    expect(repository.save).not.toHaveBeenCalled();
    expect(roll).toHaveBeenCalledTimes(5);
  },
);

it('discards the whole decision if enemy resolution cannot complete', async () => {
  const { service, repository, begin } = await setup(20, 10, 9, 0);
  repository.getParty.mockResolvedValue({ ...party, characters: [devCharacters[0]] });
  const { record } = await begin();
  const before = structuredClone(record);
  await expect(service.act('combat', pass)).rejects.toMatchObject(
    failure(500, 'COMBAT_ENGINE_ERROR'),
  );
  expect(record).toEqual(before);
  expect(repository.save).not.toHaveBeenCalled();
});

it('does not expose unexpected dice provider errors', async () => {
  const { service, repository } = await setup();
  await expect(service.create()).rejects.toMatchObject(failure(500, 'COMBAT_ENGINE_ERROR'));
  expect(repository.create).not.toHaveBeenCalled();
});

it.each([
  ['P1001', 503, 'DATABASE_UNAVAILABLE'],
  ['P2002', 500, 'INTERNAL_SERVER_ERROR'],
] as const)(
  'translates %s without exposing database internals',
  async (code, status, translated) => {
    const { service, getCurrentUserId } = await setup();
    getCurrentUserId.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Internal detail', {
        code,
        clientVersion: '7.10.0',
      }),
    );
    await expect(service.getActive()).rejects.toMatchObject(failure(status, translated));
  },
);
