import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { expect, it, vi } from 'vitest';
import { checkProgression, reconcileParty } from '../src/modules/progression/reconciliation.js';
import { grantReward } from '../src/modules/rewards/reward.repository.js';
import {
  attack,
  classicOwner,
  db,
  initiative,
  otherId,
  otherPartyId,
  ownerId,
  partyId,
  route,
  start,
  stored,
} from './combat.fixture.js';
import {
  ledger,
  lethal,
  populateRewardParty,
  prepareReward,
  reachChief,
  strike,
} from './reward.fixture.js';

const runs = '/api/adventure-runs';
const hideout = { adventureId: 'goblin-hideout' };
const noParty = { code: 'PARTY_NOT_FOUND' };
const inconsistent = { code: 'PROGRESSION_STATE_INCONSISTENT' };

function newCampaign() {
  const now = new Date();
  return {
    id: randomUUID(),
    userId: ownerId,
    campaignId: 'last-bell',
    contentVersion: '1.0.0',
    rulesetVersion: 'xp-v1',
    progressionMode: 'XP',
    creationKey: randomUUID(),
    creationFingerprint: 'a'.repeat(64),
    createdAt: now,
    updatedAt: now,
  };
}

// Solo la prueba puede mover un grupo con su historial completo a una campaña.
// Conservamos IDs, versiones y snapshots válidos para que el ámbito sea la única barrera.
async function moveToCampaign(keepClassic = true) {
  const campaign = newCampaign();
  await db.$transaction(async (tx) => {
    await tx.campaignRun.create({ data: campaign });
    await tx.party.update({
      where: { id: partyId },
      data: { campaignRunId: campaign.id, gold: 0 },
    });
    const hero = await tx.character.updateMany({
      where: { partyId, isProtagonist: true },
      data: { protagonistOrdinal: 1 },
    });
    expect(hero.count).toBe(1);
    if (keepClassic)
      await tx.party.update({ where: { id: otherPartyId }, data: { userId: ownerId } });
  });
  return campaign.id;
}

it('refuses to reconcile a classic party transferred after diagnosis', async () => {
  await db.character.updateMany({ where: { partyId }, data: { experience: 400 } });
  const { owners, database, characters } = await checkProgression(db);
  expect(owners.get(partyId)).toBe(ownerId);
  expect(characters.find((row) => row.partyId === partyId)?.status).toBe('PENDING');
  const before = await db.character.findMany({ where: { partyId } });
  await db.party.update({ where: { id: partyId, userId: ownerId }, data: { userId: otherId } });

  expect((await checkProgression(db, classicOwner)).characters).toEqual([]);
  await expect(reconcileParty(db, classicOwner, database)).rejects.toMatchObject(inconsistent);
  expect(await db.character.findMany({ where: { partyId } })).toEqual(before);
  const current = await checkProgression(db, { partyId, userId: otherId });
  expect(current.characters).toMatchObject([{ partyId, status: 'PENDING' }]);
});

it('keeps classic not-found and no-content responses for a campaign-only owner', async () => {
  const game = await start([...initiative]);
  const combat = await game.create();
  await moveToCampaign(false);
  const original = await stored(combat.combatId);
  await game.http.get('/api/party').expect(404, noParty);
  await game.http.get(runs + '/active').expect(204, '');
  await game.http.get(route + '/active').expect(404, noParty);
  await game.http.post(runs).send(hideout).expect(404, noParty);
  await game.http.post(route).expect(404, noParty);
  expect(await stored(combat.combatId)).toEqual(original);
});

it('ignores a valid active narrative attempt even before checking its version', async () => {
  const combat = await prepareReward();
  const campaignRunId = await moveToCampaign();
  const original = await ledger();
  const game = await start([...initiative, ...initiative]);
  const combatUrl = route + '/' + combat.combatId;
  const runUrl = runs + '/' + combat.adventureRunId;
  const decision = { expectedLastCombatId: combat.combatId, expectedCombatVersion: combat.version };
  const missingRun = { code: 'ADVENTURE_RUN_NOT_FOUND' };
  const missingCombat = { code: 'COMBAT_NOT_FOUND' };
  await game.http.get(runs + '/active').expect(204, '');
  await game.http.get(route + '/active').expect(204, '');
  await game.http.get(runUrl).expect(404, missingRun);
  await game.http.get(combatUrl).expect(404, missingCombat);
  for (const version of [combat.version, combat.version + 1]) {
    await game.http
      .post(combatUrl + '/actions')
      .send(attack('e2', version))
      .expect(404, missingCombat);
    for (const action of ['continue', 'abandon']) {
      await game.http
        .post(runUrl + '/' + action)
        .send({ ...decision, expectedCombatVersion: version })
        .expect(404, missingRun);
    }
  }
  await expect(
    game.adventures.abandon({
      userId: ownerId,
      adventureRunId: combat.adventureRunId,
      encounterIndex: 1,
      status: 'ACTIVE',
      ...decision,
    }),
  ).rejects.toMatchObject({ status: 404, response: missingRun });
  const { body } = await game.http
    .get('/api/party')
    .query({ partyId, campaignRunId })
    .expect('Cache-Control', 'no-store')
    .expect(200);
  expect(body).toMatchObject({ id: otherPartyId, gold: 9, characters: [{ name: 'Finn' }] });
  for (const override of [{ campaignRunId }, { partyId }]) {
    await game.http.post(route).send(override).expect(400, { code: 'INVALID_REQUEST' });
    await game.http
      .post(runs)
      .send({ ...hideout, ...override })
      .expect(400, { code: 'INVALID_REQUEST' });
  }
  const training = await game.create();
  expect((await stored(training.combatId)).adventureRun.partyId).toBe(otherPartyId);
  await game.http.get(route + '/active').expect(200, { ...training, events: [] });
  await game.http
    .post(runs + '/' + training.adventureRunId + '/abandon')
    .send({ expectedLastCombatId: training.combatId, expectedCombatVersion: training.version })
    .expect(200);
  const next = await game.http.post(runs).send(hideout).expect(201);
  expect((await stored(next.body.combat.combatId)).adventureRun.partyId).toBe(otherPartyId);
  await game.http.get(runs + '/active').expect(200, next.body.run);
  expect(await ledger()).toEqual(original);
});

it('rejects a classic protagonist with a narrative ordinal in the DTO and both starts', async () => {
  await db.character.updateMany({ where: { partyId }, data: { protagonistOrdinal: 1 } });
  const game = await start([]);
  await game.http.get('/api/party').expect(500, inconsistent);
  await game.http.post(route).expect(500, inconsistent);
  await game.http.post(runs).send(hideout).expect(500, inconsistent);
  expect(await db.adventureRun.count({ where: { partyId } })).toBe(0);
  const report = await checkProgression(db, classicOwner);
  expect(report.characters).toMatchObject([{ ...inconsistent, status: 'INCONSISTENT' }]);
  await expect(reconcileParty(db, classicOwner, report.database)).rejects.toMatchObject(
    inconsistent,
  );
});

it('filters progression reads and rejects direct reconciliation of a campaign party', async () => {
  await populateRewardParty();
  await moveToCampaign();
  await db.character.updateMany({
    where: { partyId: { in: [partyId, otherPartyId] } },
    data: { experience: 400 },
  });
  const before = await ledger();
  const report = await checkProgression(db);
  expect(report.characters.filter((hero) => hero.partyId === partyId)).toEqual([]);
  expect((await checkProgression(db, classicOwner)).characters).toEqual([]);
  const [classic] = before.otherParty.characters;
  expect(report.characters.filter((hero) => hero.partyId === otherPartyId)).toMatchObject([
    { id: classic.id, status: 'PENDING' },
  ]);
  await expect(reconcileParty(db, classicOwner, report.database)).rejects.toMatchObject(
    inconsistent,
  );
  expect(await ledger()).toEqual(before);
  expect(
    await reconcileParty(db, { partyId: otherPartyId, userId: ownerId }, report.database),
  ).toMatchObject({
    updated: 1,
    skipped: 0,
    updatedIds: [classic.id],
  });
  expect(await ledger()).toEqual({
    ...before,
    otherParty: {
      ...before.otherParty,
      characters: [{ ...classic, level: 2, maxHp: 20, updatedAt: expect.any(Date) }],
    },
  });
});

it('settles only the classic party even when the owner has another campaign', async () => {
  await populateRewardParty();
  // El grupo secundario recibe su propia partida. El principal mantiene su plantilla clásica.
  const campaign = await db.campaignRun.create({ data: newCampaign() });
  await db.party.update({
    where: { id: otherPartyId },
    data: { campaignRunId: campaign.id, userId: ownerId, gold: 0 },
  });
  await db.character.updateMany({
    where: { partyId: otherPartyId },
    data: { protagonistOrdinal: 1, experience: 400 },
  });
  const before = await ledger();
  const combat = await reachChief();
  const game = await start([...lethal]);
  const save = vi.spyOn(game.repository, 'save');
  await strike(game, combat).expect(200);
  const after = await ledger();
  expect(after.otherParty).toEqual(before.otherParty);
  expect(after.party.gold).toBe(before.party.gold + 25);
  const entries = before.party.characters
    .filter((c) => c.partySlot !== null)
    .map((c) => ({
      characterId: c.id,
      characterName: c.name,
      xp: 100,
    }));
  expect(after.runs[0].reward?.experienceGrants).toEqual({ schemaVersion: 1, entries });
  expect(after.party.characters.map((c) => c.experience)).toEqual(
    before.party.characters.map((c) => c.experience + (c.partySlot === null ? 0 : 100)),
  );

  // Incluso con propietario, grupo, participantes y plan clásicos válidos,
  // no se puede asociar un recibo a otro intento de la misma cuenta.
  const attempt = await db.adventureRun.create({
    data: {
      partyId: otherPartyId,
      ...hideout,
      contentVersion: '1.1.0',
      status: 'COMPLETED',
      startedAt: campaign.createdAt,
      finishedAt: campaign.createdAt,
    },
  });
  const [[candidate]] = save.mock.calls;
  const reward = candidate.reward;
  if (!reward) throw new Error('Expected winning hit');
  vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  await expect(
    db.$transaction((tx) => grantReward(tx, { ...candidate, adventureRunId: attempt.id }, reward)),
  ).rejects.toMatchObject({ status: 500, response: { code: 'REWARD_STATE_INCONSISTENT' } });
  expect(await db.adventureReward.count({ where: { adventureRunId: attempt.id } })).toBe(0);
  expect(await ledger()).toEqual(after);
});

it('revalidates scope on a winning hit and rejects direct economic settlement without relying on gold', async () => {
  const combat = await prepareReward();
  const game = await start([...lethal]);
  const save = game.repository.save.bind(game.repository);
  const observed = vi.spyOn(game.repository, 'save').mockImplementationOnce(async (input) => {
    await moveToCampaign();
    return save(input);
  });
  await strike(game, combat).expect(404, noParty);
  const [[candidate]] = observed.mock.calls;
  expect(candidate).toMatchObject({
    runStatus: 'COMPLETED',
    status: 'VICTORY',
    reward: { gold: 25 },
  });
  const before = await ledger();
  expect(before.runs[0]).toMatchObject({ status: 'ACTIVE', reward: null });
  expect(before.runs[0].combats[1]).toMatchObject({ version: combat.version, status: 'ACTIVE' });
  const reward = candidate.reward;
  if (!reward) throw new Error('Expected winning hit');
  vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  // Con oro cero el CHECK de parties no impediría un pago indebido de XP.
  for (const gold of [reward.gold, 0]) {
    await expect(
      db.$transaction(async (tx) => {
        await tx.combat.update({
          where: { id: candidate.combatId },
          data: { status: 'VICTORY', version: { increment: 1 }, snapshot: candidate.snapshot },
        });
        await tx.adventureRun.update({
          where: { id: candidate.adventureRunId },
          data: { status: 'COMPLETED', finishedAt: new Date() },
        });
        await grantReward(tx, candidate, { ...reward, gold });
      }),
    ).rejects.toMatchObject({ status: 500, response: { code: 'REWARD_STATE_INCONSISTENT' } });
    expect(await ledger()).toEqual(before);
  }
});
