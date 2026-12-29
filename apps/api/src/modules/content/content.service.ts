import { Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common';
import { abilityDefinitionSchema } from '@rpg/engine';
import { z } from 'zod';
import {
  goblinHideout,
  trainingGround,
  type AdventureDefinition,
  type CombatContent,
} from './training.js';

export type { AdventureDefinition, CombatContent, EncounterDefinition } from './training.js';

const catalog: readonly AdventureDefinition[] = [trainingGround, goblinHideout];
const identifier = z
  .string()
  .max(100)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/);
const version = z
  .string()
  .max(30)
  .regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
const encounterSchema = z.strictObject({
  id: identifier,
  name: z.string().regex(/\S/),
  enemyIds: z.array(identifier).min(1),
});

const adventureSchema = z.object({
  adventureId: identifier,
  contentVersion: version,
  name: z.string().regex(/\S/),
  description: z.string().regex(/\S/),
  type: z.enum(['TRAINING', 'ADVENTURE']),
  encounters: z
    .array(encounterSchema)
    .min(1)
    .max(32768)
    .refine((entries) => new Set(entries.map(({ id }) => id)).size === entries.length),
});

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

export function validateCatalog(adventures: readonly AdventureDefinition[]): void {
  const ids = new Set<string>();
  for (const adventure of adventures) {
    if (!adventureSchema.safeParse(adventure).success || ids.has(adventure.adventureId))
      invalidContent();
    ids.add(adventure.adventureId);
    for (const encounter of adventure.encounters) validateContent({ ...adventure, encounter });
  }
}

function freezeContent(value: object): void {
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object') freezeContent(child);
  }
  Object.freeze(value);
}

@Injectable()
export class ContentService {
  constructor() {
    validateCatalog(catalog);
    freezeContent(catalog);
  }

  catalog(): readonly AdventureDefinition[] {
    return catalog;
  }

  adventure(adventureId: string, contentVersion?: string): AdventureDefinition {
    const adventure = catalog.find((item) => item.adventureId === adventureId);
    if (contentVersion === undefined) {
      if (!adventure) throw new NotFoundException({ code: 'ADVENTURE_NOT_FOUND' });
      return adventure;
    }
    if (!adventure) throw new InternalServerErrorException({ code: 'CONTENT_NOT_FOUND' });
    if (adventure.contentVersion !== contentVersion) {
      throw new InternalServerErrorException({ code: 'CONTENT_VERSION_NOT_FOUND' });
    }
    return adventure;
  }

  encounter(adventure: AdventureDefinition, index: number): CombatContent {
    const encounter = adventure.encounters[index];
    if (!encounter) throw new InternalServerErrorException({ code: 'CONTENT_NOT_FOUND' });
    const { adventureId, contentVersion, abilities, classes, enemies } = adventure;
    return Object.freeze({ adventureId, contentVersion, abilities, classes, enemies, encounter });
  }

  training(): CombatContent {
    return this.encounter(trainingGround, 0);
  }

  resolve(adventureId: string, contentVersion: string, encounterId: string): CombatContent {
    const adventure = this.adventure(adventureId, contentVersion);
    return this.encounter(
      adventure,
      adventure.encounters.findIndex(({ id }) => id === encounterId),
    );
  }
}
