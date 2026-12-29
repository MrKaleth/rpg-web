import { isDeepStrictEqual } from 'node:util';
import { InternalServerErrorException, Logger } from '@nestjs/common';
import type { GrantedRewardsDto } from '../adventures/dto/adventure-response.dto.js';
import type { RewardDefinition } from '../content/content.service.js';
import { prepareReward, rewardPlanSchema, type RewardPlan } from './reward-plan.js';

export function inconsistentReward(reason: string, code = 'REWARD_STATE_INCONSISTENT'): never {
  Logger.error(reason, 'RewardService');
  throw new InternalServerErrorException({ code });
}

export function planReward(
  rewards: RewardDefinition | null,
  participants: Parameters<typeof prepareReward>[1],
): RewardPlan | null {
  if (!rewards) return null;
  try {
    return prepareReward(rewards, participants);
  } catch {
    inconsistentReward('Invalid reward definition or participants');
  }
}

// La lista canónica también fija el orden y los nombres históricos de los destinatarios.
export function checkPlan(expected: RewardPlan | null, actual: RewardPlan | null): void {
  if (!isDeepStrictEqual(expected, actual)) inconsistentReward('Reward does not match the victory');
}

interface Receipt {
  gold: number;
  experienceGrants: unknown;
  grantedAt: Date;
}

export function readReceipt(
  expected: RewardPlan | null,
  receipt: Receipt | null,
): GrantedRewardsDto | null {
  if (!receipt) {
    if (expected) inconsistentReward('Missing reward receipt');
    return null;
  }
  if (!expected) inconsistentReward('Unexpected reward receipt');
  const { gold, experienceGrants, grantedAt } = receipt;
  const parsed = rewardPlanSchema.safeParse({ gold, experienceGrants });
  if (!parsed.success || !Number.isFinite(grantedAt.getTime())) {
    inconsistentReward('Invalid reward receipt', 'INVALID_REWARD_RECEIPT');
  }
  checkPlan(expected, parsed.data);
  return {
    gold: parsed.data.gold,
    experienceGrants: parsed.data.experienceGrants.entries.map((entry) => ({ ...entry })),
    grantedAt: grantedAt.toISOString(),
  };
}
