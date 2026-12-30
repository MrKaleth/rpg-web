import { InternalServerErrorException } from '@nestjs/common';
import { getClassResources, getLevelProgress, type Attribute } from '@rpg/engine';
import type { Prisma } from '../../generated/prisma/client.js';
import type { ClassId } from '../content/campaigns.js';

const level = getLevelProgress(0).targetLevel;
const templates = {
  fighter: {
    name: 'Guerrero',
    description: 'Resiste los golpes en primera línea y ataca con su espada.',
    maxHp: 12,
    attributes: {
      strength: 16,
      dexterity: 12,
      constitution: 14,
      intelligence: 10,
      wisdom: 13,
      charisma: 8,
    },
  },
  cleric: {
    name: 'Clérigo',
    description: 'Cura a sus aliados y refuerza sus defensas.',
    maxHp: 10,
    attributes: {
      strength: 10,
      dexterity: 12,
      constitution: 14,
      intelligence: 10,
      wisdom: 16,
      charisma: 13,
    },
  },
  wizard: {
    name: 'Mago',
    description: 'Lanza fuego a un enemigo o alcanza a varios con una explosión arcana.',
    maxHp: 8,
    attributes: {
      strength: 8,
      dexterity: 14,
      constitution: 14,
      intelligence: 16,
      wisdom: 12,
      charisma: 10,
    },
  },
} satisfies Record<
  ClassId,
  { name: string; description: string; maxHp: number; attributes: Record<Attribute, number> }
>;

function template(classId: ClassId) {
  if (!Object.hasOwn(templates, classId))
    throw new InternalServerErrorException({ code: 'CAMPAIGN_STATE_INCONSISTENT' });
  return templates[classId];
}

export function classPreview(classId: ClassId) {
  const { name, description, attributes, maxHp } = template(classId);
  return {
    classId,
    name,
    description,
    attributes: { ...attributes },
    maxHp,
    resourceLimits: getClassResources(classId, level),
  };
}

export function createProtagonist({ name, classId }: { name: string; classId: ClassId }) {
  const { attributes, maxHp } = template(classId);
  return {
    name,
    classId,
    ...attributes,
    level,
    experience: 0,
    maxHp,
    isProtagonist: true,
    protagonistOrdinal: 1,
    partySlot: 0,
    companionId: null,
  } satisfies Omit<Prisma.CharacterCreateManyInput, 'id' | 'partyId'>;
}
