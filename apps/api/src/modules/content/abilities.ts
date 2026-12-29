import type { AbilityDefinition } from '@rpg/engine';

export const abilities = {
  'sword-strike': {
    id: 'sword-strike',
    name: 'Espadazo',
    description:
      'Ataca a un enemigo con la espada e inflige 1d8 de daño más tu modificador de Fuerza.',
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
  heal: {
    id: 'heal',
    name: 'Curación',
    description: 'Un aliado recupera 1d8 puntos de golpe más tu modificador de Sabiduría.',
    category: 'SPELL',
    actionCost: 'ACTION',
    resourceCost: { resourceId: 'spell_slot_1', amount: 1 },
    targeting: 'SINGLE_ALLY',
    resolution: { type: 'AUTOMATIC' },
    effects: [{ type: 'HEAL', dice: { count: 1, sides: 8 }, modifierFrom: 'wisdom' }],
  },
  protect: {
    id: 'protect',
    name: 'Protección',
    description: 'Aumenta en 2 la clase de armadura de un aliado durante dos turnos completos.',
    category: 'SPELL',
    actionCost: 'ACTION',
    resourceCost: null,
    targeting: 'SINGLE_ALLY',
    resolution: { type: 'AUTOMATIC' },
    effects: [{ type: 'STAT_MODIFIER', stat: 'ARMOR_CLASS', value: 2, durationTurns: 2 }],
  },
  'fire-bolt': {
    id: 'fire-bolt',
    name: 'Proyectil ígneo',
    description: 'Lanza una chispa que inflige 1d10 de daño de fuego a un enemigo.',
    category: 'SPELL',
    actionCost: 'ACTION',
    resourceCost: null,
    targeting: 'SINGLE_ENEMY',
    resolution: { type: 'ATTACK', attribute: 'intelligence' },
    effects: [
      { type: 'DAMAGE', dice: { count: 1, sides: 10 }, modifierFrom: null, damageType: 'FIRE' },
    ],
  },
  'arcane-blast': {
    id: 'arcane-blast',
    name: 'Explosión arcana',
    description:
      'Inflige 2d6 de daño arcano a todos los enemigos. Quienes superen la salvación de Destreza reciben la mitad.',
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
  bite: {
    id: 'bite',
    name: 'Mordisco',
    description: 'Muerde a un enemigo y le inflige 1d6 de daño más tu modificador de Fuerza.',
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
} satisfies Record<string, AbilityDefinition>;
