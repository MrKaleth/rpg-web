import { Logger } from '@nestjs/common';
import { beforeAll, expect, it, vi } from 'vitest';
import { createPrismaClient } from '../src/database/prisma-client.js';
import type { CombatResponseDto } from '../src/modules/combat/dto/combat-response.dto.js';
import { db, otherPartyId, partyId, start } from './combat.fixture.js';
import { ledger, lethal, prepareReward, strike } from './reward.fixture.js';

const steps = ['combat', 'run', 'receipt', 'gold', 'first XP', 'second XP'] as const;
type Step = (typeof steps)[number];
type Fault = Step | 'invalid insert' | 'duplicate PK' | 'zero parties' | 'zero characters';
type Ledger = Awaited<ReturnType<typeof ledger>>;

// Los POST con fallos usan su propio pool. Las comprobaciones con ledger() nunca leen de él.
let writer: ReturnType<typeof createPrismaClient>;
beforeAll(() => {
  writer = createPrismaClient();
  return () => writer.$disconnect();
});

function injectFailure(fault: Fault) {
  const writes: string[] = [];
  let insertError: unknown;
  let characters = 0;
  function after(step: Step, count: number) {
    writes.push(count === 1 ? step : step + ' x' + count);
    if (fault === step) throw new Error('Failure after ' + step);
  }
  const client = writer.$extends({
    query: {
      combat: {
        async updateMany({ args, query }) {
          const result = await query(args);
          after('combat', result.count);
          return result;
        },
      },
      adventureRun: {
        async updateMany({ args, query }) {
          const result = await query(args);
          after('run', result.count);
          return result;
        },
      },
      adventureReward: {
        async create({ args, query }) {
          try {
            // Ambos rechazos proceden de PostgreSQL, dentro de la transacción del ataque.
            if (fault === 'invalid insert')
              return await query({ ...args, data: { ...args.data, gold: -1 } });
            const result = await query(args);
            after('receipt', 1);
            if (fault === 'duplicate PK') return await query(args);
            return result;
          } catch (error) {
            insertError = error;
            throw error;
          }
        },
      },
      party: {
        async updateMany({ args, query }) {
          const result = await query(
            fault === 'zero parties'
              ? {
                  ...args,
                  where: { AND: [args.where ?? {}, { id: otherPartyId }, { id: partyId }] },
                }
              : args,
          );
          after('gold', result.count);
          return result;
        },
      },
      character: {
        async updateMany({ args, query }) {
          characters++;
          const zero = fault === 'zero characters' && characters === 3;
          const result = await query(
            zero
              ? {
                  ...args,
                  where: { AND: [args.where ?? {}, { partyId: otherPartyId }, { partyId }] },
                }
              : args,
          );
          if (characters <= 2) after(characters === 1 ? 'first XP' : 'second XP', result.count);
          else writes.push('last XP x' + result.count);
          return result;
        },
      },
    },
  });
  return { client, writes, insertError: () => insertError };
}

async function retryOnce(combat: CombatResponseDto, before: Ledger) {
  const clean = await start([...lethal]);
  const success = await strike(clean, combat).expect(200);
  expect(success.body).toMatchObject({
    status: 'VICTORY',
    runPhase: 'COMPLETED',
    version: combat.version + 1,
    events: expect.arrayContaining([{ type: 'COMBAT_ENDED', outcome: 'VICTORY' }]),
  });

  const committed = await ledger();
  expect(committed.otherParty).toEqual(before.otherParty);
  expect(committed.runs).toHaveLength(1);
  const [run] = committed.runs;
  expect(run.status).toBe('COMPLETED');
  expect(run.combats[0]).toEqual(before.runs[0].combats[0]);
  expect(run.combats[1]).toMatchObject({
    id: combat.combatId,
    status: 'VICTORY',
    version: combat.version + 1,
  });
  const entries = before.party.characters
    .filter((member) => member.partySlot !== null)
    .map(({ id, name }) => ({ characterId: id, characterName: name, xp: 100 }));
  expect(run.reward).toMatchObject({
    adventureRunId: combat.adventureRunId,
    gold: 25,
    experienceGrants: { schemaVersion: 1, entries },
  });
  expect(committed.party.gold).toBe(before.party.gold + 25);
  expect(committed.party.characters).toEqual(
    before.party.characters.map((member) =>
      member.partySlot === null
        ? member
        : { ...member, experience: member.experience + 100, updatedAt: expect.any(Date) },
    ),
  );

  await strike(clean, combat).expect(409, { code: 'COMBAT_VERSION_CONFLICT' });
  expect(await ledger()).toEqual(committed);
}

it.each([...steps, 'invalid insert', 'duplicate PK', 'zero parties', 'zero characters'] as const)(
  'undoes all writes on %s and accepts one retry of the original decision',
  async (fault) => {
    const combat = await prepareReward();
    const before = await ledger();
    expect(before.runs[0].reward).toBeNull();
    const probe = injectFailure(fault);
    const client = await start([...lethal], probe.client);
    vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
    const economic =
      fault === 'duplicate PK' || fault === 'zero parties' || fault === 'zero characters';
    await strike(client, combat).expect(500, {
      code: economic ? 'REWARD_STATE_INCONSISTENT' : 'INTERNAL_SERVER_ERROR',
    });
    expect(await ledger()).toEqual(before);
    switch (fault) {
      case 'invalid insert':
        expect(probe.writes).toEqual(['combat', 'run']);
        expect(probe.insertError()).toBeInstanceOf(Error);
        break;
      case 'duplicate PK':
        expect(probe.writes).toEqual(['combat', 'run', 'receipt']);
        expect(probe.insertError()).toMatchObject({
          code: 'P2002',
          meta: {
            modelName: 'AdventureReward',
            driverAdapterError: {
              cause: { originalCode: '23505', constraint: { index: 'adventure_rewards_pkey' } },
            },
          },
        });
        break;
      case 'zero parties':
        expect(probe.writes).toEqual(['combat', 'run', 'receipt', 'gold x0']);
        break;
      case 'zero characters':
        expect(probe.writes).toEqual([...steps, 'last XP x0']);
        break;
      default:
        expect(probe.writes).toEqual(steps.slice(0, steps.indexOf(fault) + 1));
    }
    await retryOnce(combat, before);
  },
);

it.each(['gold', 'experience'] as const)(
  'rolls back a grant exceeding the int4 limit of %s',
  async (field) => {
    const combat = await prepareReward();
    const original = await ledger();
    const last = lastParticipant(original);
    const limit = 2_147_483_647;
    if (field === 'gold') await db.party.update({ where: { id: partyId }, data: { gold: limit } });
    else
      await db.character.update({ where: { id: last.id, partyId }, data: { experience: limit } });
    const before = await ledger();
    const client = await start([...lethal]);
    vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
    await strike(client, combat).expect(500, { code: 'REWARD_STATE_INCONSISTENT' });
    expect(await ledger()).toEqual(before);

    if (field === 'gold')
      await db.party.update({
        where: { id: partyId },
        data: { gold: original.party.gold, updatedAt: original.party.updatedAt },
      });
    else
      await db.character.update({
        where: { id: last.id, partyId },
        data: { experience: last.experience, updatedAt: last.updatedAt },
      });
    expect(await ledger()).toEqual(original);
    await retryOnce(combat, original);
  },
);

function lastParticipant({ party }: Ledger) {
  const participants = party.characters.filter((member) => member.partySlot !== null);
  return participants.sort((a, b) => a.id.localeCompare(b.id))[participants.length - 1];
}

it('revalidates the last UUID against its owner after preparing the reward', async () => {
  const combat = await prepareReward();
  const original = await ledger();
  const last = lastParticipant(original);
  const client = await start([...lethal]);
  const save = client.repository.save.bind(client.repository);
  let before: Ledger | undefined;
  vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  vi.spyOn(client.repository, 'save').mockImplementationOnce(async (input) => {
    // Una escritura independiente cambia la pertenencia después de la lectura preliminar.
    await db.character.update({
      where: { id: last.id, partyId },
      data: { partyId: otherPartyId, partySlot: null, isProtagonist: false },
    });
    before = await ledger();
    return save(input);
  });
  const result = await strike(client, combat).expect(500);
  expect(result.body).toEqual({
    code: expect.stringMatching(/^(REWARD_STATE_INCONSISTENT|INVALID_COMBAT_SNAPSHOT)$/),
  });
  expect(before).toBeDefined();
  expect(await ledger()).toEqual(before);
  await db.character.update({
    where: { id: last.id, partyId: otherPartyId },
    data: {
      partyId,
      partySlot: last.partySlot,
      isProtagonist: last.isProtagonist,
      updatedAt: last.updatedAt,
    },
  });
  expect(await ledger()).toEqual(original);
  await retryOnce(combat, original);
});

it.each(['missing plan', 'wrong amount', 'missing participant', 'duplicate', 'extra reserve'])(
  'discards the candidate before settlement on %s',
  async (fault) => {
    const combat = await prepareReward();
    const before = await ledger();
    const client = await start([...lethal], writer);
    const save = client.repository.save.bind(client.repository);
    const log = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
    vi.spyOn(client.repository, 'save').mockImplementationOnce((input) => {
      const plan = input.reward;
      if (!plan) throw new Error('Expected an eligible final victory');
      if (fault === 'missing plan') return save({ ...input, reward: null });
      const entries = [...plan.experienceGrants.entries];
      if (fault === 'wrong amount') entries[0] = { ...entries[0], xp: entries[0].xp + 1 };
      if (fault === 'missing participant') entries.pop();
      if (fault === 'duplicate') entries[1] = entries[0];
      if (fault === 'extra reserve') {
        const reserve = before.party.characters.find(({ partySlot }) => partySlot === null);
        if (!reserve) throw new Error('Missing reserve');
        entries.push({ characterId: reserve.id, characterName: reserve.name, xp: entries[0].xp });
      }
      return save({
        ...input,
        reward: { ...plan, experienceGrants: { schemaVersion: 1, entries } },
      });
    });
    await strike(client, combat).expect(500, { code: 'REWARD_STATE_INCONSISTENT' });
    expect(log).toHaveBeenCalled();
    expect(await ledger()).toEqual(before);
    await retryOnce(combat, before);
  },
);
