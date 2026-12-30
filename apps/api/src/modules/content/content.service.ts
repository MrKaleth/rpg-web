import { Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { abilityDefinitionSchema, validateNarrativeGraph, type NarrativeGraph } from '@rpg/engine';
import { z } from 'zod';
import {
  campaignSchema,
  lastBell,
  type CampaignDefinition,
  type CampaignEdition,
} from './campaigns.js';
import { identifier, version } from './identifiers.js';
import { lastBellGraph } from './last-bell.js';
import {
  goblinHideout,
  goblinHideoutV1_0_0,
  trainingGround,
  type AdventureDefinition,
  type CombatContent,
} from './training.js';

export type {
  AdventureDefinition,
  CombatContent,
  EncounterDefinition,
  RewardDefinition,
} from './training.js';

// La pertenencia a esta lista determina la vigencia, al margen del orden y la numeración.
const current: readonly AdventureDefinition[] = [trainingGround, goblinHideout];
const historical: readonly AdventureDefinition[] = [goblinHideoutV1_0_0];

type CampaignSource =
  | { kind: 'LEGACY'; definition: CampaignDefinition }
  | { kind: 'NARRATIVE'; definition: CampaignDefinition; graph: NarrativeGraph };

const campaignSources: readonly CampaignSource[] = [
  { kind: 'LEGACY', definition: lastBell },
  {
    kind: 'NARRATIVE',
    definition: { ...lastBell, contentVersion: '1.1.0', classes: [...lastBell.classes] },
    graph: lastBellGraph,
  },
];
// La publicación de 1.1.0 necesita la persistencia de C2.2.
const currentCampaigns = ['last-bell@1.1.0'];

const encounterSchema = z.strictObject({
  id: identifier,
  name: z.string().regex(/\S/),
  enemyIds: z.array(identifier).min(1),
});

const rewardsSchema = z
  .strictObject({
    gold: z.int32().nonnegative(),
    xpPerCharacter: z.int32().nonnegative(),
  })
  .refine(({ gold, xpPerCharacter }) => gold > 0 || xpPerCharacter > 0);

const adventureSchema = z
  .object({
    adventureId: identifier,
    contentVersion: version,
    name: z.string().regex(/\S/),
    description: z.string().regex(/\S/),
    type: z.enum(['TRAINING', 'ADVENTURE']),
    rewards: rewardsSchema.nullable(),
    encounters: z
      .array(encounterSchema)
      .min(1)
      .max(32768)
      .refine((entries) => new Set(entries.map(({ id }) => id)).size === entries.length),
  })
  .refine(({ type, rewards }) => type !== 'TRAINING' || rewards === null);

function invalidContent(): never {
  throw new InternalServerErrorException({ code: 'INVALID_CONTENT' });
}

export function definition<T>(catalog: Readonly<Record<string, T>>, id: string): T {
  if (!Object.hasOwn(catalog, id)) {
    throw new InternalServerErrorException({ code: 'CONTENT_NOT_FOUND' });
  }
  return catalog[id];
}

export function validateContent(content: CombatContent): void {
  if (!encounterSchema.safeParse(content.encounter).success) invalidContent();
  for (const [id, ability] of Object.entries(content.abilities)) {
    if (
      !identifier.safeParse(id).success ||
      ability.id !== id ||
      !abilityDefinitionSchema.safeParse(ability).success
    ) {
      invalidContent();
    }
  }
  for (const enemyId of content.encounter.enemyIds) definition(content.enemies, enemyId);
  for (const [key, profile] of [
    ...Object.entries(content.classes),
    ...Object.entries(content.enemies),
  ]) {
    if (
      !identifier.safeParse(key).success ||
      !profile.abilities.length ||
      new Set(profile.abilities).size !== profile.abilities.length
    )
      invalidContent();
    for (const [resourceId, capacity] of Object.entries(profile.resourceLimits)) {
      if (
        !identifier.safeParse(resourceId).success ||
        !Number.isSafeInteger(capacity) ||
        capacity < 0
      )
        invalidContent();
    }
    for (const id of profile.abilities) {
      const cost = definition(content.abilities, id).resourceCost;
      if (cost && definition(profile.resourceLimits, cost.resourceId) < cost.amount) {
        invalidContent();
      }
    }
  }
}

export function validateCatalog(
  active: readonly AdventureDefinition[],
  archived: readonly AdventureDefinition[] = [],
): void {
  const ids = new Set(active.map((entry) => entry.adventureId));
  if (!ids.size || ids.size !== active.length) invalidContent();
  const versions = new Set<string>();
  for (const adventure of [...active, ...archived]) {
    if (!adventureSchema.safeParse(adventure).success || !ids.has(adventure.adventureId))
      invalidContent();
    const key = `${adventure.adventureId}@${adventure.contentVersion}`;
    if (versions.has(key)) invalidContent();
    versions.add(key);
    for (const encounter of adventure.encounters) validateContent({ ...adventure, encounter });
  }
}

function freezeContent(value: object): void {
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') freezeContent(child);
  }
  Object.freeze(value);
}

function editionKey({ campaignId, contentVersion }: CampaignDefinition) {
  return `${campaignId}@${contentVersion}`;
}

export function validateCampaigns(
  available: readonly CampaignDefinition[],
  archived: readonly CampaignDefinition[],
): void {
  const ids = new Set(available.map((entry) => entry.campaignId));
  if (!ids.size || ids.size !== available.length) invalidContent();
  const versions = new Set<string>();
  for (const campaign of [...available, ...archived]) {
    if (!campaignSchema.safeParse(campaign).success || !ids.has(campaign.campaignId))
      invalidContent();
    const key = editionKey(campaign);
    if (versions.has(key)) invalidContent();
    versions.add(key);
  }
}

export function buildCampaignCatalog(
  sources: readonly CampaignSource[],
  selected: readonly string[],
) {
  const pending = new Set(selected);
  const available: CampaignDefinition[] = [];
  const unlisted: CampaignDefinition[] = [];
  for (const { definition } of sources) {
    if (pending.delete(editionKey(definition))) available.push(definition);
    else unlisted.push(definition);
  }
  if (pending.size || available.length !== selected.length) invalidContent();
  validateCampaigns(available, unlisted);

  const editions = new Map<string, CampaignEdition>();
  for (const source of sources) {
    const { definition } = source;
    const key = editionKey(definition);
    freezeContent(definition);
    if (source.kind === 'LEGACY') {
      editions.set(key, definition);
    } else {
      const narrative = validateNarrativeGraph(source.graph, definition.classes, key);
      editions.set(key, Object.freeze({ ...definition, narrative }));
    }
  }
  return {
    available: Object.freeze(available),
    resolve: (id: string, version: string) => editions.get(`${id}@${version}`),
  };
}

@Injectable()
export class ContentService {
  private readonly campaignCatalog = buildCampaignCatalog(campaignSources, currentCampaigns);

  constructor() {
    validateCatalog(current, historical);
    freezeContent(current);
    freezeContent(historical);
  }

  campaigns(): readonly CampaignDefinition[] {
    return this.campaignCatalog.available;
  }

  campaign(id: string): CampaignDefinition {
    const campaign = this.campaigns().find((entry) => entry.campaignId === id);
    if (!campaign) throw new NotFoundException({ code: 'CAMPAIGN_NOT_FOUND' });
    return campaign;
  }

  savedCampaign(id: string, version: string): CampaignEdition {
    // La definición fijada puede estar retirada del catálogo de nuevas partidas.
    const campaign = this.campaignCatalog.resolve(id, version);
    if (!campaign) throw new InternalServerErrorException({ code: 'CAMPAIGN_STATE_INCONSISTENT' });
    return campaign;
  }

  catalog(): readonly AdventureDefinition[] {
    return current;
  }

  adventure(adventureId: string, contentVersion?: string): AdventureDefinition {
    const adventure = current.find((item) => item.adventureId === adventureId);
    if (contentVersion === undefined) {
      if (!adventure) throw new NotFoundException({ code: 'ADVENTURE_NOT_FOUND' });
      return adventure;
    }
    if (!adventure) throw new InternalServerErrorException({ code: 'CONTENT_NOT_FOUND' });
    if (adventure.contentVersion === contentVersion) return adventure;
    const saved = historical.find(
      (item) => item.adventureId === adventureId && item.contentVersion === contentVersion,
    );
    if (!saved) throw new InternalServerErrorException({ code: 'CONTENT_VERSION_NOT_FOUND' });
    return saved;
  }

  encounter(adventure: AdventureDefinition, index: number): CombatContent {
    const encounter = adventure.encounters[index];
    if (!encounter) throw new InternalServerErrorException({ code: 'CONTENT_NOT_FOUND' });
    const { adventureId, contentVersion, abilities, classes, enemies } = adventure;
    return Object.freeze({ adventureId, contentVersion, abilities, classes, enemies, encounter });
  }

  training(): CombatContent {
    return this.encounter(this.adventure(trainingGround.adventureId), 0);
  }

  resolve(adventureId: string, contentVersion: string, encounterId: string): CombatContent {
    const adventure = this.adventure(adventureId, contentVersion);
    return this.encounter(
      adventure,
      adventure.encounters.findIndex(({ id }) => id === encounterId),
    );
  }
}
