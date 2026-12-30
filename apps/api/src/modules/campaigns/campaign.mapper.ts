import type { CampaignDecision } from '../../generated/prisma/client.js';
import { narrativeDetail } from './campaign-narrative.js';
import {
  classIdSchema,
  type CampaignEdition,
  type CampaignDefinition,
} from '../content/campaigns.js';
import { PartyMapper } from '../party/party.mapper.js';
import { inconsistentCampaign } from './campaign-errors.js';
import type { CampaignRecord } from './campaign.repository.js';
import type {
  CampaignDto,
  CampaignSummaryDto,
  CampaignDetailDto,
} from './campaign-response.dto.js';
import { classPreview } from './protagonist.factory.js';

export function campaignDto(def: CampaignDefinition): CampaignDto {
  const {
    campaignId,
    title,
    description,
    contentVersion,
    rulesetVersion,
    progressionMode,
    initialLevel,
    levelCap,
    maxSuccessions,
    classes,
  } = def;
  return {
    campaignId,
    title,
    description,
    contentVersion,
    rulesetVersion,
    progressionMode,
    initialLevel,
    levelCap,
    maxSuccessions,
    classes: classes.map((id) => classPreview(id)),
  };
}

export function inspect(run: CampaignRecord, def: CampaignDefinition) {
  const party = run.party;
  if (
    !party ||
    party.userId !== run.userId ||
    party.campaignRunId !== run.id ||
    party.gold !== 0 ||
    run.rulesetVersion !== def.rulesetVersion ||
    run.progressionMode !== def.progressionMode ||
    run.campaignId !== def.campaignId ||
    run.contentVersion !== def.contentVersion
  )
    inconsistentCampaign();
  for (const c of party.characters) {
    const parsed = classIdSchema.safeParse(c.classId);
    if (!parsed.success || (c.isProtagonist && !def.classes.includes(parsed.data)))
      inconsistentCampaign();
    if (c.isProtagonist && (c.protagonistOrdinal === null || c.partySlot !== 0))
      inconsistentCampaign();
    if (
      c.protagonistOrdinal !== null &&
      (c.companionId !== null || (!c.isProtagonist && c.partySlot !== null))
    )
      inconsistentCampaign();
  }
  const heroes = party.characters.filter((c) => c.isProtagonist);
  if (
    heroes.length > 1 ||
    (run.status === 'ACTIVE' && !heroes.length) ||
    (run.status === 'SUCCESSION_PENDING' && heroes.length)
  )
    inconsistentCampaign();
  const heroClass = heroes.length ? classIdSchema.parse(heroes[0].classId) : null;
  const header = {
    campaignRunId: run.id,
    campaignId: run.campaignId,
    title: def.title,
    contentVersion: run.contentVersion,
    status: run.status,
    outcome: run.outcome,
    version: run.version,
    createdAt: run.createdAt.toISOString(),
    updatedAt: run.updatedAt.toISOString(),
    endedAt: run.endedAt?.toISOString() ?? null,
  };
  // El resumen y el detalle validan la misma ficha, incluso si solo se devuelve su nivel.
  // Los antiguos protagonistas conservan su ordinal y nunca se presentan como reservas.
  const current = party.characters.filter((c) => c.isProtagonist || c.protagonistOrdinal === null);
  const { characters } = PartyMapper.toResponse({ ...party, characters: current });
  return {
    header,
    hero: heroes[0],
    heroClass,
    party: {
      id: party.id,
      name: party.name,
      characters: characters.map((c, i) => ({
        ...c,
        protagonistOrdinal: current[i].protagonistOrdinal,
      })),
    },
  };
}

export function campaignSummary(run: CampaignRecord, def: CampaignDefinition): CampaignSummaryDto {
  const { header, hero } = inspect(run, def);
  return {
    ...header,
    protagonist: hero
      ? { id: hero.id, name: hero.name, classId: hero.classId, level: hero.level }
      : null,
  };
}

export function campaignDetail(
  run: CampaignRecord & { decisions: CampaignDecision[] },
  def: CampaignEdition,
): CampaignDetailDto {
  const { header, party, hero, heroClass } = inspect(run, def);
  return {
    ...header,
    rulesetVersion: run.rulesetVersion,
    progressionMode: def.progressionMode,
    narrative: narrativeDetail(run, def, heroClass),
    currentProtagonistId: hero?.id ?? null,
    party,
  };
}
