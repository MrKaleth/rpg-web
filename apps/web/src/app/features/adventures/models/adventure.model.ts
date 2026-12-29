import type { CombatResponse } from '../../combat/models/combat.model';

export type AdventureType = 'TRAINING' | 'ADVENTURE';
export type RunPhase = 'IN_COMBAT' | 'BETWEEN_ENCOUNTERS' | 'COMPLETED' | 'FAILED' | 'ABANDONED';
export type RunOperation = 'RESUME_COMBAT' | 'CONTINUE' | 'ABANDON' | 'VIEW_RESULT';

export interface RewardPreviewDto {
  gold: number;
  xpPerCharacter: number;
}

export interface ExperienceGrantDto {
  characterId: string;
  characterName: string;
  xp: number;
}

export interface GrantedRewardsDto {
  gold: number;
  experienceGrants: ExperienceGrantDto[];
  grantedAt: string;
}

export interface AdventureDto {
  adventureId: string;
  name: string;
  description: string;
  type: AdventureType;
  rewardPreview: RewardPreviewDto | null;
  totalEncounters: number;
}

export interface AdventureRunResponseDto {
  id: string;
  adventureId: string;
  contentVersion: string;
  name: string;
  type: AdventureType;
  status: 'ACTIVE' | 'COMPLETED' | 'FAILED' | 'ABANDONED';
  runPhase: RunPhase;
  rewardPreview: RewardPreviewDto | null;
  grantedRewards: GrantedRewardsDto | null;
  totalEncounters: number;
  completedEncounters: number;
  activeCombatId: string | null;
  lastCombat: {
    id: string;
    status: 'ACTIVE' | 'VICTORY' | 'DEFEAT' | 'ABANDONED';
    version: number;
    encounterIndex: number;
    encounterId: string;
    name: string;
  };
  nextEncounter: { id: string; name: string } | null;
  party: {
    id: string;
    name: string;
    classId: string;
    currentHp: number;
    maxHp: number;
    nextHp: number | null;
    resources: Record<string, { current: number; max: number }>;
  }[];
  operations: RunOperation[];
  startedAt: string;
  finishedAt: string | null;
}

export interface EncounterResponseDto {
  run: AdventureRunResponseDto;
  combat: CombatResponse;
}

export interface RunDecision {
  expectedLastCombatId: string;
  expectedCombatVersion: number;
}
