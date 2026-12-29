import {
  getClassResources,
  type CombatantInput,
  type CombatContext,
  type ResourceId,
} from '@rpg/engine';
import { abilities } from './abilities.js';

export type CombatProfile = Pick<
  CombatantInput,
  'armorClass' | 'abilities' | 'savingThrowProficiencies'
> & {
  resourceLimits: Record<ResourceId, number>;
};

type EnemyDefinition = CombatProfile &
  Pick<CombatantInput, 'name' | 'level' | 'maxHp' | 'attributes'>;

export interface EncounterDefinition {
  id: string;
  name: string;
  enemyIds: readonly string[];
}

interface AdventureContent {
  adventureId: string;
  contentVersion: string;
  abilities: CombatContext['abilities'];
  classes: Readonly<Record<string, CombatProfile>>;
  enemies: Readonly<Record<string, EnemyDefinition>>;
}

export interface CombatContent extends AdventureContent {
  encounter: EncounterDefinition;
}

export type RewardDefinition = Readonly<{
  gold: number;
  xpPerCharacter: number;
}>;

export interface AdventureDefinition extends AdventureContent {
  name: string;
  description: string;
  type: 'TRAINING' | 'ADVENTURE';
  encounters: readonly EncounterDefinition[];
  rewards: RewardDefinition | null;
}

const patrol: EncounterDefinition = {
  id: 'goblin-patrol',
  name: 'Patrulla de goblins',
  enemyIds: ['goblin', 'goblin'],
};

export const trainingGround: AdventureDefinition = {
  adventureId: 'training-ground',
  contentVersion: '1.0.0',
  type: 'TRAINING',
  rewards: null,
  name: 'Campo de entrenamiento',
  description: 'Practica las habilidades de tu grupo en un combate contra dos goblins.',
  encounters: [patrol],
  abilities,
  classes: {
    fighter: {
      armorClass: 16,
      abilities: ['sword-strike'],
      savingThrowProficiencies: ['strength', 'constitution'],
      resourceLimits: getClassResources('fighter', 1),
    },
    cleric: {
      armorClass: 15,
      abilities: ['sword-strike', 'heal', 'protect'],
      savingThrowProficiencies: ['wisdom', 'charisma'],
      resourceLimits: getClassResources('cleric', 1),
    },
    wizard: {
      armorClass: 12,
      abilities: ['fire-bolt', 'arcane-blast'],
      savingThrowProficiencies: ['intelligence', 'wisdom'],
      resourceLimits: getClassResources('wizard', 1),
    },
  },
  enemies: {
    goblin: {
      name: 'Goblin',
      level: 1,
      maxHp: 7,
      armorClass: 13,
      attributes: {
        strength: 12,
        dexterity: 14,
        constitution: 10,
        intelligence: 10,
        wisdom: 8,
        charisma: 8,
      },
      abilities: ['bite'],
      savingThrowProficiencies: [],
      resourceLimits: {},
    },
  },
};

export const goblinHideoutV1_0_0: AdventureDefinition = {
  adventureId: 'goblin-hideout',
  contentVersion: '1.0.0',
  type: 'ADVENTURE',
  rewards: null,
  name: 'La guarida de los goblins',
  description:
    'Supera la patrulla y derrota al jefe de la guarida. Conserva fuerzas para el segundo combate.',
  encounters: [
    patrol,
    {
      id: 'goblin-chief',
      name: 'El jefe de la guarida',
      enemyIds: ['goblin-chief', 'goblin'],
    },
  ],
  abilities,
  classes: trainingGround.classes,
  enemies: {
    ...trainingGround.enemies,
    'goblin-chief': {
      ...trainingGround.enemies['goblin'],
      name: 'Jefe goblin',
      maxHp: 14,
      armorClass: 14,
      attributes: { ...trainingGround.enemies['goblin'].attributes, strength: 14 },
    },
  },
};

export const goblinHideout: AdventureDefinition = {
  ...goblinHideoutV1_0_0,
  contentVersion: '1.1.0',
  rewards: { gold: 25, xpPerCharacter: 100 },
};
