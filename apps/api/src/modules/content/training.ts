import type { CombatantInput, CombatContext, ResourceId } from '@rpg/engine';
import { abilities } from './abilities.js';

export type CombatProfile = Pick<
  CombatantInput,
  'armorClass' | 'abilities' | 'savingThrowProficiencies'
> & {
  resourceLimits: Record<ResourceId, number>;
};

type EnemyDefinition = CombatProfile &
  Pick<CombatantInput, 'name' | 'level' | 'maxHp' | 'attributes'>;

export interface CombatContent {
  adventureId: string;
  contentVersion: string;
  encounter: { id: string; name: string; enemyIds: string[] };
  abilities: CombatContext['abilities'];
  classes: Readonly<Record<string, CombatProfile>>;
  enemies: Readonly<Record<string, EnemyDefinition>>;
}

export const trainingGround: CombatContent = {
  adventureId: 'training-ground',
  contentVersion: '1.0.0',
  encounter: {
    id: 'goblin-patrol',
    name: 'Patrulla de goblins',
    enemyIds: ['goblin', 'goblin'],
  },
  abilities,
  classes: {
    fighter: {
      armorClass: 16,
      abilities: ['sword-strike'],
      savingThrowProficiencies: ['strength', 'constitution'],
      resourceLimits: {},
    },
    cleric: {
      armorClass: 15,
      abilities: ['sword-strike', 'heal', 'protect'],
      savingThrowProficiencies: ['wisdom', 'charisma'],
      resourceLimits: { spell_slot_1: 2 },
    },
    wizard: {
      armorClass: 12,
      abilities: ['fire-bolt', 'arcane-blast'],
      savingThrowProficiencies: ['intelligence', 'wisdom'],
      resourceLimits: { spell_slot_1: 2 },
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
