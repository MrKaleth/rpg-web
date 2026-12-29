import { Logger } from '@nestjs/common';
import { beforeAll, expect, it, vi } from 'vitest';
import { createPrismaClient } from '../src/database/prisma-client.js';
import type { CombatResponseDto } from '../src/modules/combat/dto/combat-response.dto.js';
import { db, otherPartyId, partyId, start } from './combat.fixture.js';
import { ledger, lethal, prepareReward, reachChief, strike } from './reward.fixture.js';
import {
  progressed,
  setExperience,
  reconcile,
  reconciliationReport,
  type Ledger,
} from './reward-progression.fixture.js';

const steps = [
  'combat',
  'run',
  'receipt',
  'gold',
  'first XP',
  'second XP',
  'last XP',
  'gold read',
  'character read',
] as const;
const anomalies = [
  'invalid insert',
  'duplicate PK',
  'zero parties',
  'zero characters',
  'multiple characters',
  'incorrect final HP',
  'incorrect final gold',
  'negative XP',
  'fractional XP',
] as const;
type Step = (typeof steps)[number];
type Fault = Step | (typeof anomalies)[number] | 'observe';

// Los POST con fallos usan su propio pool. Las comprobaciones con ledger() nunca leen de él.
let writer: ReturnType<typeof createPrismaClient>;
beforeAll(() => {
  writer = createPrismaClient();
  return () => writer.$disconnect();
});

async function withHistory() {
  const historical = await prepareReward();
  const client = await start([...lethal]);
  await strike(client, historical).expect(200);
  await client.stop();
  const combat = await reachChief();
  await setExperience(200);
  const before = await ledger();
  expect(before.runs).toHaveLength(2);
  expect(before.runs.find((run) => run.id === historical.adventureRunId)?.reward).toMatchObject({
    gold: 25,
  });
  expect(before.runs.find((run) => run.id === combat.adventureRunId)?.reward).toBeNull();
  return { combat, before };
}

async function unchanged(before: Ledger) {
  expect(await ledger()).toEqual(before);
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM parties WHERE id=${partyId}::uuid FOR UPDATE NOWAIT`;
    await tx.$queryRaw`SELECT id FROM adventure_runs WHERE party_id=${partyId}::uuid FOR UPDATE NOWAIT`;
    await tx.$queryRaw`SELECT id FROM combats WHERE adventure_run_id IN
      (SELECT id FROM adventure_runs WHERE party_id=${partyId}::uuid) FOR UPDATE NOWAIT`;
    await tx.$queryRaw`SELECT id FROM characters WHERE party_id IN
      (${partyId}::uuid, ${otherPartyId}::uuid) FOR UPDATE NOWAIT`;
    await tx.$queryRaw`SELECT adventure_run_id FROM adventure_rewards WHERE adventure_run_id IN
      (SELECT id FROM adventure_runs WHERE party_id=${partyId}::uuid) FOR UPDATE NOWAIT`;
  });
}

function injectFailure(fault: Fault) {
  const writes: string[] = [];
  let insertError: unknown;
  let characters = 0;
  const upgrades: object[] = [];
  function after(step: Step, count: number) {
    writes.push(count === 1 ? step : step + ' x' + count);
    if (fault === step) throw new Error('Failure after ' + step);
  }
  const client = writer.$extends({
    query: {
      // CHECK e INTEGER impiden persistir estos valores. Alterar únicamente la lectura
      // de la fila bloqueada permite probar la validación después del cierre real.
      async $queryRaw({ args, query }) {
        const rows = await query(args);
        if (
          (fault === 'negative XP' || fault === 'fractional XP') &&
          writes.length === 2 &&
          Array.isArray(rows) &&
          rows.length === 3 &&
          rows.every((row) => Object.hasOwn(row, 'experience'))
        ) {
          writes.push(fault);
          return rows.map((row, index) =>
            index === 2 ? { ...row, experience: fault === 'negative XP' ? -1 : 200.5 } : row,
          );
        }
        return rows;
      },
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
        async findUnique({ args, query }) {
          const result = await query(args);
          if (characters === 3) after('gold read', 1);
          return result;
        },
        async updateMany({ args, query }) {
          const result = await query(
            fault === 'zero parties'
              ? {
                  ...args,
                  where: { AND: [args.where ?? {}, { id: otherPartyId }, { id: partyId }] },
                }
              : fault === 'incorrect final gold'
                ? { ...args, data: { gold: { increment: 24 } } }
                : args,
          );
          after('gold', result.count);
          return result;
        },
      },
      character: {
        async findMany({ args, query }) {
          const result = await query(args);
          if (characters === 3) after('character read', result.length === 3 ? 1 : 0);
          return result;
        },
        async updateMany({ args, query }) {
          characters++;
          upgrades.push(args.data);
          const zero = fault === 'zero characters' && characters === 3;
          const result = await query(
            zero
              ? {
                  ...args,
                  where: { AND: [args.where ?? {}, { partyId: otherPartyId }, { partyId }] },
                }
              : fault === 'incorrect final HP' && characters === 3
                ? { ...args, data: { ...args.data, maxHp: 1 } }
                : args,
          );
          // El WHERE por PK no permite producir dos filas de manera natural.
          const count = fault === 'multiple characters' && characters === 3 ? 2 : result.count;
          after(steps[3 + characters], count);
          return { count };
        },
      },
    },
  });
  return { client, writes, upgrades, insertError: () => insertError };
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
  expect(committed.runs).toHaveLength(before.runs.length);
  const current = (run: Ledger['runs'][number]) => run.id === combat.adventureRunId;
  const run = committed.runs.find(current);
  const prior = before.runs.find(current);
  if (!run || !prior) throw new Error('Missing reward attempt');
  expect(committed.runs.filter((r) => !current(r))).toEqual(before.runs.filter((r) => !current(r)));
  expect(run.status).toBe('COMPLETED');
  expect(run.combats[0]).toEqual(prior.combats[0]);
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
  expect(committed.party.characters).toEqual(progressed(before, true));

  await strike(clean, combat).expect(409, { code: 'COMBAT_VERSION_CONFLICT' });
  expect(await ledger()).toEqual(committed);
}

it.each([...steps, ...anomalies] as const)(
  'undoes all writes on %s and accepts one retry of the original decision',
  async (fault) => {
    const { combat, before } = await withHistory();
    const probe = injectFailure(fault);
    const client = await start([...lethal], probe.client);
    vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
    const economic = [
      'duplicate PK',
      'zero parties',
      'zero characters',
      'multiple characters',
      'incorrect final gold',
    ].includes(fault);
    const progression = ['incorrect final HP', 'negative XP', 'fractional XP'].includes(fault);
    await strike(client, combat).expect(500, {
      code: economic
        ? 'REWARD_STATE_INCONSISTENT'
        : progression
          ? 'PROGRESSION_STATE_INCONSISTENT'
          : 'INTERNAL_SERVER_ERROR',
    });
    await unchanged(before);
    for (const upgrade of probe.upgrades)
      expect(upgrade).toMatchObject({
        experience: { increment: 100 },
        level: 2,
        maxHp: expect.any(Number),
      });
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
      case 'multiple characters':
        expect(probe.writes).toEqual([
          ...steps.slice(0, 6),
          fault === 'zero characters' ? 'last XP x0' : 'last XP x2',
        ]);
        break;
      case 'negative XP':
      case 'fractional XP':
        expect(probe.writes).toEqual(['combat', 'run', fault]);
        break;
      case 'incorrect final HP':
        expect(probe.writes).toEqual(steps);
        break;
      case 'incorrect final gold':
        expect(probe.writes).toEqual(steps.slice(0, -1));
        break;
      default:
        expect(probe.writes).toEqual(steps.slice(0, steps.indexOf(fault) + 1));
    }
    await retryOnce(combat, before);
  },
);

it.each([
  { field: 'gold', code: 'REWARD_STATE_INCONSISTENT' },
  { field: 'experience', code: 'PROGRESSION_VALUE_OVERFLOW' },
  { field: 'maxHp', code: 'PROGRESSION_VALUE_OVERFLOW' },
  { field: 'level', code: 'PROGRESSION_STATE_INCONSISTENT' },
  { field: 'classId', code: 'INVALID_COMBAT_SNAPSHOT' },
] as const)('rejects invalid $field and preserves previous rewards', async ({ field, code }) => {
  const { combat, before: original } = await withHistory();
  const last = lastParticipant(original);
  const limit = 2_147_483_647;
  const values = { experience: limit, maxHp: 32_767, level: 2, classId: 'unknown' };
  if (field === 'gold') await db.party.update({ where: { id: partyId }, data: { gold: limit } });
  else
    await db.character.update({
      where: { id: last.id, partyId },
      data: { [field]: values[field] },
    });
  const before = await ledger();
  const probe = injectFailure('observe');
  const client = await start([...lethal], probe.client);
  vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  await strike(client, combat).expect(500, { code });
  expect(probe.writes).toEqual(field === 'classId' ? [] : ['combat', 'run']);
  await unchanged(before);
  if (field === 'gold')
    await db.party.update({
      where: { id: partyId },
      data: { gold: original.party.gold, updatedAt: original.party.updatedAt },
    });
  else
    await db.character.update({
      where: { id: last.id, partyId },
      data: { [field]: last[field], updatedAt: last.updatedAt },
    });
  await unchanged(original);
  await retryOnce(combat, original);
});

it('accepts exact INTEGER and SMALLINT maxima, zero XP and one remaining HP of capacity', async () => {
  const { combat, before } = await withHistory();
  const max = 2_147_483_647;
  const [ada, lyra, aldren] = before.party.characters;
  await db.$transaction([
    db.party.update({ where: { id: partyId }, data: { gold: max - 25 } }),
    db.character.update({
      where: { id: ada.id },
      data: { experience: max - 100, maxHp: 32_767 - 8 },
    }),
    db.character.update({ where: { id: lyra.id }, data: { experience: 0, maxHp: 1 } }),
    db.character.update({
      where: { id: aldren.id },
      data: { experience: 300, level: 2, maxHp: 14 },
    }),
  ]);
  const probe = injectFailure('observe');
  const client = await start([...lethal], probe.client);
  await strike(client, combat).expect(200);
  expect(probe.upgrades).toHaveLength(3);
  expect(probe.upgrades).toEqual(
    expect.arrayContaining([
      { experience: { increment: 100 }, level: 2, maxHp: 32_767 },
      { experience: { increment: 100 } },
      { experience: { increment: 100 } },
    ]),
  );
  expect(
    probe.upgrades.filter((data) => Object.hasOwn(data, 'level') || Object.hasOwn(data, 'maxHp')),
  ).toHaveLength(1);
  const committed = await ledger();
  expect(committed.party.gold).toBe(max);
  expect(committed.party.characters).toMatchObject([
    { id: ada.id, experience: max, maxHp: 32_767, level: 2 },
    { id: lyra.id, experience: 100, maxHp: 1, level: 1 },
    { id: aldren.id, experience: 400, maxHp: 14, level: 2 },
    before.party.characters[3],
  ]);
  await strike(client, combat).expect(409);
  await unchanged(committed);
});

function lastParticipant({ party }: Ledger) {
  const participants = party.characters.filter((member) => member.partySlot !== null);
  return participants.sort((a, b) => a.id.localeCompare(b.id))[participants.length - 1];
}

it('revalidates the last UUID against its owner after preparing the reward', async () => {
  const { combat, before: original } = await withHistory();
  const last = lastParticipant(original);
  const client = await start([...lethal], writer);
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
  if (!before) throw new Error('Ownership change not reached');
  await unchanged(before);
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
    const { combat, before } = await withHistory();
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
    await unchanged(before);
    await retryOnce(combat, before);
  },
);

it.each(['zero rows', 'multiple rows', 'throw', 'reread'])(
  'reverts a partial party reconciliation on %s and allows one retry',
  async (fault) => {
    await withHistory();
    await setExperience(300, true);
    const before = await ledger();
    const writes: string[] = [];
    const client = writer.$extends({
      query: {
        character: {
          async updateMany({ args, query }) {
            const second = writes.length === 1;
            const missing = second && fault === 'zero rows';
            const result = await query(
              missing
                ? {
                    ...args,
                    where: { AND: [args.where ?? {}, { partyId }, { partyId: otherPartyId }] },
                  }
                : args,
            );
            writes.push('updated ' + result.count);
            if (second && fault === 'throw') throw new Error('Failed after second update');
            if (second && fault === 'multiple rows') return { count: 2 };
            return result;
          },
          async findMany({ args, query }) {
            const result = await query(args);
            if (writes.length === 4 && fault === 'reread') {
              writes.push('reread');
              return result.slice(1);
            }
            return result;
          },
        },
      },
    });
    const result = reconcile(client as unknown as typeof db);
    if (fault === 'throw') await expect(result).rejects.toThrow('Failed after second update');
    else await expect(result).rejects.toMatchObject({ code: 'PROGRESSION_STATE_INCONSISTENT' });
    expect(writes).toEqual(
      fault === 'reread'
        ? ['updated 1', 'updated 1', 'updated 1', 'updated 1', 'reread']
        : ['updated 1', fault === 'zero rows' ? 'updated 0' : 'updated 1'],
    );
    await unchanged(before);
    expect(await reconcile(writer)).toEqual(reconciliationReport(before, 'all'));
    const after = await ledger();
    expect(after).toEqual({
      ...before,
      party: { ...before.party, characters: progressed(before, false, true) },
    });
    expect(await reconcile(writer)).toEqual(reconciliationReport(after, 'none'));
    await unchanged(after);
  },
);
