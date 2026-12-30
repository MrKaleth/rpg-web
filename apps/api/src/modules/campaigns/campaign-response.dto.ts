import type { NarrativeProjection } from '@rpg/engine';
import type { CampaignRunStatus } from '../../generated/prisma/client.js';
import type { CampaignDefinition } from '../content/campaigns.js';
import type { CharacterResponseDto } from '../party/dto/character-response.dto.js';
import type { classPreview } from './protagonist.factory.js';

export interface CampaignDto extends Omit<CampaignDefinition, 'classes'> {
  classes: ReturnType<typeof classPreview>[];
}

export interface CreatedCampaignDto {
  campaignRunId: string;
}

interface CampaignHeader extends CreatedCampaignDto {
  campaignId: string;
  title: string;
  contentVersion: string;
  status: CampaignRunStatus;
  outcome: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  endedAt: string | null;
}

export interface CampaignSummaryDto extends CampaignHeader {
  protagonist: Pick<CharacterResponseDto, 'id' | 'name' | 'classId' | 'level'> | null;
}

export interface CampaignDetailDto extends CampaignHeader {
  rulesetVersion: string;
  progressionMode: 'XP';
  narrative: (NarrativeProjection & { recap: { versionAfter: number; text: string }[] }) | null;
  currentProtagonistId: string | null;
  party: {
    id: string;
    name: string;
    characters: (CharacterResponseDto & { protagonistOrdinal: number | null })[];
  };
}

export interface DecisionDto {
  decisionId: string;
  campaignRunId: string;
  choiceId: string;
  versionBefore: number;
  versionAfter: number;
  committedAt: string;
}
