import type { AbilityDefinition, CombatantInput } from '../../src/index.js';

export const abilities = {
  slash: {
    id: 'slash',
    name: 'Espadazo',
    description: 'Ataca a un enemigo con una espada.',
    category: 'WEAPON',
    actionCost: 'ACTION',
    resourceCost: null,
    targeting: 'SINGLE_ENEMY',
    resolution: { type: 'ATTACK', attribute: 'strength' },
    effects: [
      {
        type: 'DAMAGE',
        dice: { count: 1, sides: 8 },
        modifierFrom: 'strength',
        damageType: 'SLASHING',
      },
    ],
  },
  fireBolt: {
    id: 'fireBolt',
    name: 'Proyectil ígneo',
    description: 'Lanza un proyectil de fuego contra un enemigo.',
    category: 'SPELL',
    actionCost: 'ACTION',
    resourceCost: null,
    targeting: 'SINGLE_ENEMY',
    resolution: { type: 'ATTACK', attribute: 'intelligence' },
    effects: [
      { type: 'DAMAGE', dice: { count: 1, sides: 10 }, modifierFrom: null, damageType: 'FIRE' },
    ],
  },
  heal: {
    id: 'heal',
    name: 'Curación',
    description: 'Recupera puntos de golpe de un aliado.',
    category: 'SPELL',
    actionCost: 'ACTION',
    resourceCost: { resourceId: 'spell_slot_1', amount: 1 },
    targeting: 'SINGLE_ALLY',
    resolution: { type: 'AUTOMATIC' },
    effects: [{ type: 'HEAL', dice: { count: 1, sides: 8 }, modifierFrom: 'wisdom' }],
  },
  blast: {
    id: 'blast',
    name: 'Explosión arcana',
    description:
      'Inflige daño a todos los enemigos. Una salvación de Destreza lo reduce a la mitad.',
    category: 'SPELL',
    actionCost: 'ACTION',
    resourceCost: { resourceId: 'spell_slot_1', amount: 1 },
    targeting: 'ALL_ENEMIES',
    resolution: {
      type: 'SAVING_THROW',
      casterAttribute: 'intelligence',
      saveAttribute: 'dexterity',
    },
    effects: [
      {
        type: 'DAMAGE',
        dice: { count: 2, sides: 6 },
        modifierFrom: null,
        damageType: 'ARCANE',
        onSave: 'HALF',
      },
    ],
  },
  protect: {
    id: 'protect',
    name: 'Protección',
    description: 'Aumenta la CA de un aliado durante dos turnos.',
    category: 'SPELL',
    actionCost: 'ACTION',
    resourceCost: null,
    targeting: 'SINGLE_ALLY',
    resolution: { type: 'AUTOMATIC' },
    effects: [{ type: 'STAT_MODIFIER', stat: 'ARMOR_CLASS', value: 2, durationTurns: 2 }],
  },
  curse: {
    id: 'curse',
    name: 'Maldición',
    description: 'Penaliza el ataque de un enemigo si falla una salvación de Sabiduría.',
    category: 'SPELL',
    actionCost: 'ACTION',
    resourceCost: null,
    targeting: 'SINGLE_ENEMY',
    resolution: { type: 'SAVING_THROW', casterAttribute: 'wisdom', saveAttribute: 'wisdom' },
    effects: [{ type: 'STAT_MODIFIER', stat: 'ATTACK_BONUS', value: -2, durationTurns: 2 }],
  },
  bite: {
    id: 'bite',
    name: 'Mordisco',
    description: 'Muerde a un enemigo.',
    category: 'WEAPON',
    actionCost: 'ACTION',
    resourceCost: null,
    targeting: 'SINGLE_ENEMY',
    resolution: { type: 'ATTACK', attribute: 'strength' },
    effects: [
      {
        type: 'DAMAGE',
        dice: { count: 1, sides: 6 },
        modifierFrom: 'strength',
        damageType: 'PIERCING',
      },
    ],
  },
  crushingBlow: {
    id: 'crushingBlow',
    name: 'Golpe aplastante',
    description: 'Daña al objetivo y debilita su defensa durante dos turnos.',
    category: 'CLASS_FEATURE',
    actionCost: 'ACTION',
    resourceCost: null,
    targeting: 'SINGLE_ENEMY',
    resolution: { type: 'ATTACK', attribute: 'strength' },
    effects: [
      {
        type: 'DAMAGE',
        dice: { count: 1, sides: 6 },
        modifierFrom: 'strength',
        damageType: 'BLUDGEONING',
      },
      { type: 'STAT_MODIFIER', stat: 'ARMOR_CLASS', value: -1, durationTurns: 2 },
    ],
  },
} satisfies Record<string, AbilityDefinition>;

export const dario: CombatantInput = {
  id: 'dario',
  source: { type: 'CHARACTER', characterId: 'hero', classId: 'fighter' },
  side: 'PLAYER',
  name: 'Dario',
  level: 1,
  attributes: {
    strength: 16,
    dexterity: 12,
    constitution: 14,
    intelligence: 10,
    wisdom: 13,
    charisma: 8,
  },
  maxHp: 12,
  currentHp: 12,
  armorClass: 16,
  savingThrowProficiencies: ['strength', 'constitution'],
  abilities: ['slash', 'crushingBlow'],
  resources: {},
};

export const lyra: CombatantInput = {
  id: 'lyra',
  source: { type: 'CHARACTER', characterId: 'companion-lyra', classId: 'cleric' },
  side: 'PLAYER',
  name: 'Lyra',
  level: 1,
  attributes: {
    strength: 10,
    dexterity: 12,
    constitution: 14,
    intelligence: 10,
    wisdom: 16,
    charisma: 13,
  },
  maxHp: 10,
  currentHp: 10,
  armorClass: 15,
  savingThrowProficiencies: ['wisdom', 'charisma'],
  abilities: ['heal', 'protect', 'curse'],
  resources: { spell_slot_1: { current: 2, max: 2 } },
};

export const aldren: CombatantInput = {
  id: 'aldren',
  source: { type: 'CHARACTER', characterId: 'companion-aldren', classId: 'wizard' },
  side: 'PLAYER',
  name: 'Aldren',
  level: 1,
  attributes: {
    strength: 8,
    dexterity: 14,
    constitution: 14,
    intelligence: 16,
    wisdom: 12,
    charisma: 10,
  },
  maxHp: 8,
  currentHp: 8,
  armorClass: 12,
  savingThrowProficiencies: ['intelligence', 'wisdom'],
  abilities: ['fireBolt', 'blast'],
  resources: { spell_slot_1: { current: 2, max: 2 } },
};

export function goblin(id = 'goblin'): CombatantInput {
  return {
    id,
    source: { type: 'ENEMY', enemyId: 'goblin' },
    side: 'ENEMY',
    name: 'Trasgo',
    level: 1,
    attributes: {
      strength: 12,
      dexterity: 14,
      constitution: 10,
      intelligence: 10,
      wisdom: 8,
      charisma: 8,
    },
    maxHp: 7,
    currentHp: 7,
    armorClass: 13,
    savingThrowProficiencies: [],
    abilities: ['bite'],
    resources: {},
  };
}

export function skeleton(id = 'skeleton'): CombatantInput {
  const enemy = goblin(id);
  return {
    ...enemy,
    source: { type: 'ENEMY', enemyId: 'skeleton' },
    name: 'Esqueleto',
    attributes: { ...enemy.attributes, constitution: 15, intelligence: 6, charisma: 5 },
    maxHp: 13,
    currentHp: 13,
  };
}
