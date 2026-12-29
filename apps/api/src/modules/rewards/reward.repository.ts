import type { CombatSnapshot } from '@rpg/engine';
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
  // El plan validado contiene exactamente una entrada por jugador del primer encuentro.
  const grants = [...experienceGrants.entries].sort((a, b) =>
    a.characterId < b.characterId ? -1 : a.characterId > b.characterId ? 1 : 0,
  );
  const locked = await lockCharacters(
    tx,
    partyId,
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
  const owner = await tx.party.findUnique({
    where: { id: partyId, userId },
    select: { gold: true },
  });
  if (!owner || !Number.isInteger(owner.gold) || owner.gold < 0 || owner.gold > maxBalance - gold)
    inconsistentReward('Invalid party balance or gold overflow');
  await tx.adventureReward.create({
    data: { adventureRunId, gold, experienceGrants },
    select: { adventureRunId: true },
  });
  const party = await tx.party.updateMany({
    where: { id: partyId, userId, gold: { lte: maxBalance - gold } },
    data: { gold: { increment: gold } },
  });
  if (party.count !== 1) inconsistentReward('Party not updated or gold overflow');
  for (const { id: characterId, xp, improvement } of plans) {
    const character = await tx.character.updateMany({
      where: { id: characterId, partyId, experience: { lte: maxBalance - xp } },
      data: { experience: { increment: xp }, ...improvement },
    });
    if (character.count !== 1) inconsistentReward('Character not updated or experience overflow');
  }
  const saved = await tx.party.findUnique({
    where: { id: partyId, userId },
    select: { gold: true },
  });
  if (saved?.gold !== owner.gold + gold) inconsistentReward('Incorrect final gold');
  await verifyProgression(tx, partyId, plans);
}
