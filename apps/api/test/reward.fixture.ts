import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { devCharacters } from '../prisma/development-data.js';
import type { EncounterResponseDto } from '../src/modules/adventures/dto/adventure-response.dto.js';
import type { CombatResponseDto } from '../src/modules/combat/dto/combat-response.dto.js';
import { attack, db, otherId, otherPartyId, partyId, route, start } from './combat.fixture.js';

type Client = Awaited<ReturnType<typeof start>>;
export const ordinary = [20, 6, 6];
export const lethal = [20, 4, 4];

export async function populateRewardParty() {
  // El orden por UUID debe ser distinto del orden de presentación del recibo.
  const ids = [randomUUID(), randomUUID()].sort().reverse();
  await db.$transaction([
    db.party.create({ data: { id: otherPartyId, userId: otherId, name: 'Other party', gold: 9 } }),
    db.character.createMany({
      data: [
        ...devCharacters.slice(1).map((caster, i) => ({ ...caster, id: ids[i], partyId })),
        {
          ...devCharacters[0],
          id: randomUUID(),
          partyId,
          name: 'Reserve',
          isProtagonist: false,
          partySlot: null,
          experience: 13,
        },
        {
          ...devCharacters[0],
          id: randomUUID(),
          partyId: otherPartyId,
          name: 'Finn',
          experience: 7,
        },
      ],
    }),
  ]);
}

export function strike({ http }: Client, combat: CombatResponseDto) {
  const target = combat.state.activeCombatantId === 'p1' ? 'e1' : 'e2';
  return http.post(`${route}/${combat.combatId}/actions`).send(attack(target, combat.version));
}

// Los dos ataques a la patrulla y el ataque al jefe pasan por HTTP y el motor real.
export async function reachChief(final = true): Promise<CombatResponseDto> {
  const order = [20, 15, 12, 8, 7];
  const rolls = [...order, ...ordinary, ...lethal, ...order, ...(final ? ordinary : [])];
  const client = await start(rolls);
  const path = '/api/adventure-runs';
  const first: EncounterResponseDto = (
    await client.http.post(path).send({ adventureId: 'goblin-hideout' }).expect(201)
  ).body;
  const hit: CombatResponseDto = (await strike(client, first.combat).expect(200)).body;
  const victory: CombatResponseDto = (await strike(client, hit).expect(200)).body;
  expect(victory.runPhase).toBe('BETWEEN_ENCOUNTERS');
  const next: EncounterResponseDto = (
    await client.http
      .post(`${path}/${first.run.id}/continue`)
      .send({ expectedLastCombatId: victory.combatId, expectedCombatVersion: victory.version })
      .expect(201)
  ).body;
  const combat: CombatResponseDto = final
    ? (await strike(client, next.combat).expect(200)).body
    : next.combat;
  expect(rolls).toEqual([]);
  expect(combat).toMatchObject({
    status: 'ACTIVE',
    encounterIndex: 1,
    version: final ? 1 : 0,
    state: { activeCombatantId: final ? 'p2' : 'p1' },
  });
  await client.stop();
  return combat;
}

export async function prepareReward(final = true) {
  await populateRewardParty();
  return reachChief(final);
}

function readParty(id: string) {
  return db.party.findUniqueOrThrow({
    where: { id },
    include: { characters: { orderBy: [{ partySlot: 'asc' }, { id: 'asc' }] } },
  });
}

export async function balances() {
  const [party, otherParty] = await db.$transaction([readParty(partyId), readParty(otherPartyId)], {
    isolationLevel: 'RepeatableRead',
  });
  return { party, otherParty };
}

export async function ledger() {
  // Incluso durante una carrera, todos los recursos se comparan en la misma revisión.
  const [party, otherParty, history, receipts] = await db.$transaction(
    [
      readParty(partyId),
      readParty(otherPartyId),
      db.adventureRun.findMany({
        where: { partyId },
        orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
        include: { combats: { orderBy: { encounterIndex: 'asc' } } },
      }),
      db.adventureReward.findMany({ where: { adventureRun: { partyId } } }),
    ],
    { isolationLevel: 'RepeatableRead' },
  );
  const rewards = new Map(receipts.map((receipt) => [receipt.adventureRunId, receipt]));
  const runs = history.map((run) => ({ ...run, reward: rewards.get(run.id) ?? null }));
  return { party, otherParty, runs };
}
