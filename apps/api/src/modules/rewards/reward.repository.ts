import { Prisma } from '../../generated/prisma/client.js';
import type { RewardPlan } from './reward-plan.js';
import { inconsistentReward } from './reward.service.js';

const maxBalance = 2_147_483_647;

// El llamador ya posee los bloqueos del grupo, el intento y el combate, en ese orden.
export async function grantReward(
  tx: Prisma.TransactionClient,
  run: { userId: string; partyId: string; adventureRunId: string },
  plan: RewardPlan,
): Promise<void> {
  const { userId, partyId, adventureRunId } = run;
  const { gold, experienceGrants } = plan;
  // El plan validado contiene exactamente una entrada por jugador del primer encuentro.
  const grants = [...experienceGrants.entries].sort((a, b) =>
    a.characterId < b.characterId ? -1 : a.characterId > b.characterId ? 1 : 0,
  );
  const ids = grants.map(({ characterId }) => Prisma.sql`${characterId}::uuid`);
  const locked = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM characters WHERE party_id = ${partyId}::uuid AND id IN (${Prisma.join(ids)})
    ORDER BY id ASC FOR UPDATE
  `;
  if (
    locked.length !== grants.length ||
    locked.some(({ id }, index) => id !== grants[index].characterId)
  ) {
    inconsistentReward('Reward recipients do not belong to the locked party');
  }
  await tx.adventureReward.create({
    data: { adventureRunId, gold, experienceGrants },
    select: { adventureRunId: true },
  });
  const party = await tx.party.updateMany({
    where: { id: partyId, userId, gold: { lte: maxBalance - gold } },
    data: { gold: { increment: gold } },
  });
  if (party.count !== 1) inconsistentReward('Party not updated or gold overflow');
  for (const { characterId, xp } of grants) {
    const character = await tx.character.updateMany({
      where: { id: characterId, partyId, experience: { lte: maxBalance - xp } },
      data: { experience: { increment: xp } },
    });
    if (character.count !== 1) inconsistentReward('Character not updated or experience overflow');
  }
}
