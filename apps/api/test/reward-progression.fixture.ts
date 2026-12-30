import { expect } from 'vitest';
import { createPrismaClient } from '../src/database/prisma-client.js';
import { reconcileParty } from '../src/modules/progression/reconciliation.js';
import { classicOwner, db, partyId } from './combat.fixture.js';
import type { ledger } from './reward.fixture.js';

export type Ledger = Awaited<ReturnType<typeof ledger>>;

export function reconciliationReport(before: Ledger, updated: 'all' | 'active' | 'none') {
  const updatedIds: string[] = [];
  const skippedIds: string[] = [];
  for (const { id, partySlot } of before.party.characters) {
    if (updated === 'all' || (updated === 'active' && partySlot !== null)) updatedIds.push(id);
    else skippedIds.push(id);
  }
  return {
    updated: updatedIds.length,
    skipped: skippedIds.length,
    updatedIds: updatedIds.sort(),
    skippedIds: skippedIds.sort(),
  };
}

export async function setExperience(experience: number, includeReserve = false) {
  const { count } = await db.character.updateMany({
    where: { partyId, ...(includeReserve ? {} : { partySlot: { not: null } }) },
    data: { experience },
  });
  expect(count).toBe(includeReserve ? 4 : 3);
}

export function progressed(before: Ledger, rewarded: boolean, includeReserve = false) {
  const maxima: Record<string, number> = { fighter: 20, cleric: 17, wizard: 14 };
  return before.party.characters.map((member) => {
    if (member.partySlot === null && !includeReserve) return member;
    return {
      ...member,
      experience: member.experience + (rewarded && member.partySlot !== null ? 100 : 0),
      level: 2,
      maxHp: maxima[member.classId],
      updatedAt: expect.any(Date),
    };
  });
}

export function reconcile(client: typeof db) {
  const database = process.env['POSTGRES_DB'];
  if (!database) throw new Error('Missing test database name');
  return reconcileParty(client, classicOwner, database);
}

export async function independentReconciliation() {
  const client = createPrismaClient();
  try {
    return await reconcile(client);
  } finally {
    await client.$disconnect();
  }
}
