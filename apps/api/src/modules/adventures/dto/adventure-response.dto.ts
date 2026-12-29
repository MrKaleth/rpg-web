import type { CombatResponseDto } from '../../combat/dto/combat-response.dto.js';
export type RunPhase = 'IN_COMBAT' | 'BETWEEN_ENCOUNTERS' | 'COMPLETED' | 'FAILED' | 'ABANDONED';
export type RunOperation = 'RESUME_COMBAT' | 'CONTINUE' | 'ABANDON' | 'VIEW_RESULT';
export interface RewardPreviewDto {
  gold: number;
  xpPerCharacter: number;
}
export interface GrantedRewardsDto {
  gold: number;
  experienceGrants: { characterId: string; characterName: string; xp: number }[];
  grantedAt: string;
}
export interface AdventureDto {
  adventureId: string;
  name: string;
  description: string;
  type: 'TRAINING' | 'ADVENTURE';
  rewardPreview: RewardPreviewDto | null;
  totalEncounters: number;
}
export interface AdventureRunResponseDto {
  id: string;
  adventureId: string;
  contentVersion: string;
  name: string;
  type: 'TRAINING' | 'ADVENTURE';
  status: 'ACTIVE' | 'COMPLETED' | 'FAILED' | 'ABANDONED';
  runPhase: RunPhase;
  rewardPreview: RewardPreviewDto | null;
  totalEncounters: number;
  grantedRewards: GrantedRewardsDto | null;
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
  combat: CombatResponseDto;
}
