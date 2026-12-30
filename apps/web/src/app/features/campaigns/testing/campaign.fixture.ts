import { heroFixture } from '../../party/testing/party.fixture';
import type { Campaign, CampaignDetail, CampaignSummary } from '../models/campaign.model';

export const campaignFixture: Campaign = {
  campaignId: 'last-bell',
  title: 'La última campanada',
  description:
    'Cada noche, la campana de una torre vacía dobla por alguien que aún vive. Hoy ha sonado por ti.',
  contentVersion: '1.0.0',
  rulesetVersion: 'xp-v1',
  progressionMode: 'XP',
  initialLevel: 1,
  levelCap: 2,
  maxSuccessions: 1,
  classes: [
    {
      classId: 'fighter',
      name: 'Guerrero',
      description: 'Combate cuerpo a cuerpo.',
      maxHp: 12,
      attributes: {
        strength: 16,
        dexterity: 12,
        constitution: 14,
        intelligence: 10,
        wisdom: 13,
        charisma: 8,
      },
      resourceLimits: {},
    },
    {
      classId: 'cleric',
      name: 'Clérigo',
      description: 'Cura a sus aliados.',
      maxHp: 10,
      attributes: {
        strength: 10,
        dexterity: 12,
        constitution: 14,
        intelligence: 10,
        wisdom: 16,
        charisma: 13,
      },
      resourceLimits: { spell_slot_1: 2 },
    },
    {
      classId: 'wizard',
      name: 'Mago',
      description: 'Lanza fuego.',
      maxHp: 8,
      attributes: {
        strength: 8,
        dexterity: 14,
        constitution: 14,
        intelligence: 16,
        wisdom: 12,
        charisma: 10,
      },
      resourceLimits: { spell_slot_1: 2 },
    },
  ],
};

const header = {
  campaignRunId: 'af54cf34-a78d-4272-8114-fa0e40331ba4',
  campaignId: campaignFixture.campaignId,
  title: campaignFixture.title,
  contentVersion: campaignFixture.contentVersion,
  status: 'ACTIVE',
  outcome: null,
  version: 0,
  createdAt: '2026-12-30T00:00:00.000Z',
  updatedAt: '2026-12-30T00:00:00.000Z',
  endedAt: null,
} as const;
const protagonist = {
  id: 'ac1619ec-9f4b-4a64-a057-66a24fab96d9',
  name: 'Dario',
  classId: 'fighter',
  level: 1,
};
export const summaryFixture: CampaignSummary = { ...header, protagonist };
export const detailFixture: CampaignDetail = {
  ...header,
  rulesetVersion: 'xp-v1',
  progressionMode: 'XP',
  currentProtagonistId: protagonist.id,
  party: {
    id: '3994cf34-648a-4a7c-9a9c-421233136ba4',
    name: 'Grupo de campaña',
    characters: [
      {
        ...heroFixture(1, 0),
        ...protagonist,
        protagonistOrdinal: 1,
        attributes: campaignFixture.classes[0].attributes,
      },
    ],
  },
};
