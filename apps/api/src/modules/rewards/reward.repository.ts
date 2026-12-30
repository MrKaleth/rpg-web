import type { CombatSnapshot } from '@rpg/engine';
import { classicParty, classicPartyById } from '../party/party.query.js';
import { lockCharacters, planProgression, verifyProgression } from '../progression/characters.js';
import type { Prisma } from '../../generated/prisma/client.js';
import type { RewardPlan } from './reward-plan.js';
import { inconsistentReward } from './reward.service.js';

const maxBalance = 2_147_483_647;

// El llamador ya posee los bloqueos del grupo, el intento y el combate, en ese orden.
export async function grantReward(
  tx: Prisma.TransactionClient,
  run: { userId: string; partyId: string; adventureRunId: string; snapshot: CombatSnapshot },
  plan: RewardPlan,
): Promise<void> {
  const { userId, partyId, adventureRunId } = run;
  const { gold, experienceGrants } = plan;
  // El cierre y el reparto deben pertenecer al mismo grupo clásico, incluso al
  // invocar esta función directamente con un intento y un grupo distintos.
  const scope = {
    ...classicPartyById(partyId, userId),
    adventureRuns: { some: { id: adventureRunId, status: 'COMPLETED' } },
  } satisfies Prisma.PartyWhereUniqueInput;
  const owner = await tx.party.findUnique({ where: scope, select: { gold: true } });
  if (!owner) inconsistentReward('Run does not belong to the classic party');
  if (!Number.isInteger(owner.gold) || owner.gold < 0 || owner.gold > maxBalance - gold)
    inconsistentReward('Invalid party balance or gold overflow');

  // El plan validado contiene exactamente una entrada por jugador del primer encuentro.
  const grants = [...experienceGrants.entries].sort((a, b) =>
    a.characterId < b.characterId ? -1 : a.characterId > b.characterId ? 1 : 0,
  );
  const locked = await lockCharacters(
    tx,
    run,
    grants.map((grant) => grant.characterId),
  );
  if (
    locked.length !== grants.length ||
    locked.some(({ id }, index) => id !== grants[index].characterId)
  ) {
    inconsistentReward('Reward recipients do not belong to the locked party');
  }
  const players = new Map<string, string>();
  for (const { source } of Object.values(run.snapshot.combatants)) {
    if (source.type === 'CHARACTER') players.set(source.characterId, source.classId);
  }
  const plans = locked.map((character, index) => {
    if (players.get(character.id) !== character.classId)
      inconsistentReward('Inconsistent participant class');
    return planProgression(character, grants[index].xp);
  });
  await tx.adventureReward.create({
    data: { adventureRunId, gold, experienceGrants },
    select: { adventureRunId: true },
  });
  const party = await tx.party.updateMany({
    where: { ...scope, gold: { lte: maxBalance - gold } },
    data: { gold: { increment: gold } },
  });
  if (party.count !== 1) inconsistentReward('Party not updated or gold overflow');
  for (const { id: characterId, xp, improvement } of plans) {
    const character = await tx.character.updateMany({
      where: {
        id: characterId,
        partyId,
        party: classicParty(userId),
        protagonistOrdinal: null,
        experience: { lte: maxBalance - xp },
      },
      data: { experience: { increment: xp }, ...improvement },
    });
    if (character.count !== 1) inconsistentReward('Character not updated or experience overflow');
  }
  const saved = await tx.party.findUnique({ where: scope, select: { gold: true } });
  if (saved?.gold !== owner.gold + gold) inconsistentReward('Incorrect final gold');
  await verifyProgression(tx, run, plans);
}
