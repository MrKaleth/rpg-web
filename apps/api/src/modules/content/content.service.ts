import { Injectable, InternalServerErrorException } from '@nestjs/common';
import { abilityDefinitionSchema } from '@rpg/engine';
import { trainingGround, type CombatContent } from './training.js';

export type { CombatContent } from './training.js';

export function definition<T>(catalog: Readonly<Record<string, T>>, id: string): T {
  if (!Object.hasOwn(catalog, id)) {
    throw new InternalServerErrorException({ code: 'CONTENT_NOT_FOUND' });
  }
  return catalog[id];
}

export function validateContent(content: CombatContent): void {
  for (const [id, ability] of Object.entries(content.abilities)) {
    if (ability.id !== id || !abilityDefinitionSchema.safeParse(ability).success) {
      throw new InternalServerErrorException({ code: 'INVALID_CONTENT' });
    }
  }
  for (const enemyId of content.encounter.enemyIds) definition(content.enemies, enemyId);
  for (const profile of [...Object.values(content.classes), ...Object.values(content.enemies)]) {
    for (const id of profile.abilities) {
      const cost = definition(content.abilities, id).resourceCost;
      if (cost && definition(profile.resourceLimits, cost.resourceId) < cost.amount) {
        throw new InternalServerErrorException({ code: 'INVALID_CONTENT' });
      }
    }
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
    validateContent(trainingGround);
    freezeContent(trainingGround);
  }

  training(): CombatContent {
    return trainingGround;
  }

  resolve(adventureId: string, contentVersion: string, encounterId: string): CombatContent {
    if (contentVersion !== trainingGround.contentVersion) {
      throw new InternalServerErrorException({ code: 'CONTENT_VERSION_NOT_FOUND' });
    }
    if (adventureId !== trainingGround.adventureId || encounterId !== trainingGround.encounter.id) {
      throw new InternalServerErrorException({ code: 'CONTENT_NOT_FOUND' });
    }
    return trainingGround;
  }
}
