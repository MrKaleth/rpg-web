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
  readonly narrative: Narrative | null;
  readonly rulesetVersion: string;
  readonly progressionMode: 'XP';
  readonly currentProtagonistId: string | null;
  readonly party: {
    readonly id: string;
    readonly name: string;
    readonly characters: readonly (Character & { readonly protagonistOrdinal: number | null })[];
  };
}

export interface NarrativeChoice {
  readonly choiceId: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly blockedReason: string | null;
}

export interface Narrative {
  readonly currentNodeId: string;
  readonly kind: 'SCENE' | 'CHECKPOINT';
  readonly title: string;
  readonly paragraphs: readonly string[];
  readonly choices: readonly NarrativeChoice[];
  readonly recap: readonly { readonly versionAfter: number; readonly text: string }[];
}

export interface DecisionPayload {
  readonly expectedVersion: number;
  readonly choiceId: string;
}

export interface DecisionReceipt extends CreatedCampaign {
  readonly decisionId: string;
  readonly choiceId: string;
  readonly versionBefore: number;
  readonly versionAfter: number;
  readonly committedAt: string;
}

export function isEditorialId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 64 &&
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value) &&
    value !== 'constructor' &&
    value !== 'prototype'
  );
}

export function hasFields<K extends string>(
  value: unknown,
  ...keys: K[]
): value is Record<K, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

export function validDecisionPayload(value: unknown): value is DecisionPayload {
  return (
    hasFields(value, 'expectedVersion', 'choiceId') &&
    typeof value.expectedVersion === 'number' &&
    Number.isInteger(value.expectedVersion) &&
    value.expectedVersion >= 0 &&
    value.expectedVersion <= 2147483646 &&
    isEditorialId(value.choiceId)
  );
}
