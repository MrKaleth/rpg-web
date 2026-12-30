import type { Character, CharacterAttributes } from '../../party/models/party.model';

export type ClassId = 'fighter' | 'cleric' | 'wizard';

export function isClassId(value: unknown): value is ClassId {
  return value === 'fighter' || value === 'cleric' || value === 'wizard';
}

export interface ClassPreview {
  readonly classId: ClassId;
  readonly name: string;
  readonly description: string;
  readonly maxHp: number;
  readonly attributes: CharacterAttributes;
  readonly resourceLimits: Readonly<Record<string, number>>;
}

export interface Campaign {
  readonly campaignId: string;
  readonly title: string;
  readonly description: string;
  readonly contentVersion: string;
  readonly rulesetVersion: string;
  readonly progressionMode: 'XP';
  readonly initialLevel: number;
  readonly levelCap: number;
  readonly maxSuccessions: number;
  readonly classes: readonly ClassPreview[];
}

export interface CreateCampaignRequest {
  readonly campaignId: string;
  readonly contentVersion: string;
  readonly protagonist: { readonly name: string; readonly classId: ClassId };
}

export interface CreatedCampaign {
  readonly campaignRunId: string;
}

interface CampaignHeader extends CreatedCampaign {
  readonly campaignId: string;
  readonly title: string;
  readonly contentVersion: string;
  readonly status: 'ACTIVE' | 'SUCCESSION_PENDING' | 'ENDED';
  readonly outcome: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly endedAt: string | null;
}

export interface CampaignSummary extends CampaignHeader {
  readonly protagonist: Pick<Character, 'id' | 'name' | 'classId' | 'level'> | null;
}

export interface CampaignDetail extends CampaignHeader {
  readonly rulesetVersion: string;
  readonly progressionMode: 'XP';
  readonly currentProtagonistId: string | null;
  readonly party: {
    readonly id: string;
    readonly name: string;
    readonly characters: readonly (Character & { readonly protagonistOrdinal: number | null })[];
  };
}
