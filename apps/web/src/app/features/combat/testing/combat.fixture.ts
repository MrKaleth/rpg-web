import type {
  AbilityPresentation,
  CombatantResponse,
  CombatOutcome,
  CombatResponse,
  UseAbility,
} from '../models/combat.model';

export const COMBAT_ID = '3df3d39f-0617-4c3e-8157-9633da253244';

function combatants(): Record<string, CombatantResponse> {
  const goblin: CombatantResponse = {
    id: 'e1',
    name: 'Goblin 1',
    side: 'ENEMY',
    source: { type: 'ENEMY', enemyId: 'goblin' },
    level: 1,
    initiative: 16,
    currentHp: 7,
    maxHp: 7,
    effectiveArmorClass: 13,
    resources: {},
    effects: [],
  };
  return {
    p1: {
      id: 'p1',
      name: 'Dario',
      side: 'PLAYER',
      source: { type: 'CHARACTER', classId: 'fighter' },
      level: 1,
      initiative: 12,
      currentHp: 5,
      maxHp: 12,
      effectiveArmorClass: 16,
      resources: {},
      effects: [],
    },
    p2: {
      id: 'p2',
      name: 'Lyra',
      side: 'PLAYER',
      source: { type: 'CHARACTER', classId: 'cleric' },
      level: 1,
      initiative: 18,
      currentHp: 10,
      maxHp: 10,
      effectiveArmorClass: 15,
      resources: { spell_slot_1: { current: 2, max: 2 } },
      effects: [],
    },
    p3: {
      id: 'p3',
      name: 'Aldren',
      side: 'PLAYER',
      source: { type: 'CHARACTER', classId: 'wizard' },
      level: 1,
      initiative: 14,
      currentHp: 8,
      maxHp: 8,
      effectiveArmorClass: 12,
      resources: { spell_slot_1: { current: 2, max: 2 } },
      effects: [],
    },
    e1: goblin,
    e2: { ...structuredClone(goblin), id: 'e2', name: 'Goblin 2', initiative: 9 },
  };
}

function choices(
  abilityId: string,
  targets: string[][],
  ability: AbilityPresentation,
): UseAbility[] {
  return targets.map((targetIds) => ({
    type: 'USE_ABILITY',
    abilityId,
    targetIds,
    ability: structuredClone(ability),
  }));
}

export function combatFixture(overrides: Partial<CombatResponse> = {}): CombatResponse {
  return {
    combatId: COMBAT_ID,
    adventureRunId: '68245cb4-91ee-488f-8ab7-e1a379ead0ff',
    adventureId: 'training-ground',
    adventureName: 'Campo de entrenamiento',
    adventureType: 'TRAINING',
    encounterIndex: 0,
    totalEncounters: 1,
    runPhase: 'IN_COMBAT',
    isLastCombat: true,
    version: 0,
    status: 'ACTIVE',
    encounter: { id: 'goblin-patrol', name: 'Patrulla de goblins' },
    state: {
      round: 1,
      phase: 'AWAITING_ACTION',
      activeCombatantId: 'p2',
      turnIndex: 0,
      initiativeOrder: ['p2', 'e1', 'p3', 'p1', 'e2'],
      combatants: combatants(),
      outcome: null,
    },
    availableActions: [
      ...choices('sword-strike', [['e1'], ['e2']], {
        name: 'Espadazo',
        description:
          'Ataca a un enemigo con la espada e inflige 1d8 de daño más tu modificador de Fuerza.',
        category: 'WEAPON',
        targeting: 'SINGLE_ENEMY',
        actionCost: 'ACTION',
        resourceCost: null,
      }),
      ...choices('heal', [['p2'], ['p3'], ['p1']], {
        name: 'Curación',
        description: 'Un aliado recupera 1d8 puntos de golpe más tu modificador de Sabiduría.',
        category: 'SPELL',
        targeting: 'SINGLE_ALLY',
        actionCost: 'ACTION',
        resourceCost: { resourceId: 'spell_slot_1', amount: 1 },
      }),
      ...choices('protect', [['p2'], ['p3'], ['p1']], {
        name: 'Protección',
        description: 'Aumenta en 2 la clase de armadura de un aliado durante dos turnos completos.',
        category: 'SPELL',
        targeting: 'SINGLE_ALLY',
        actionCost: 'ACTION',
        resourceCost: null,
      }),
      { type: 'END_TURN' },
    ],
    events: [],
    ...overrides,
  };
}

export function wizardFixture(overrides: Partial<CombatResponse> = {}): CombatResponse {
  const combat = combatFixture();
  return {
    ...combat,
    state: { ...combat.state, activeCombatantId: 'p3', turnIndex: 2 },
    availableActions: [
      ...choices('fire-bolt', [['e1'], ['e2']], {
        name: 'Proyectil ígneo',
        description: 'Lanza una chispa que inflige 1d10 de daño de fuego a un enemigo.',
        category: 'SPELL',
        targeting: 'SINGLE_ENEMY',
        actionCost: 'ACTION',
        resourceCost: null,
      }),
      ...choices('arcane-blast', [[]], {
        name: 'Explosión arcana',
        description:
          'Inflige 2d6 de daño arcano a todos los enemigos. Quienes superen la salvación de Destreza reciben la mitad.',
        category: 'SPELL',
        targeting: 'ALL_ENEMIES',
        actionCost: 'ACTION',
        resourceCost: { resourceId: 'spell_slot_1', amount: 1 },
      }),
      { type: 'END_TURN' },
    ],
    ...overrides,
  };
}

export function finishedFixture(outcome: CombatOutcome): CombatResponse {
  const combat = combatFixture({
    version: 3,
    status: outcome,
    runPhase: outcome === 'VICTORY' ? 'COMPLETED' : 'FAILED',
    availableActions: [],
  });
  const defeated = outcome === 'VICTORY' ? 'ENEMY' : 'PLAYER';
  for (const actor of Object.values(combat.state.combatants)) {
    if (actor.side === defeated) actor.currentHp = 0;
  }
  combat.state = { ...combat.state, outcome, phase: 'FINISHED', activeCombatantId: null };
  return combat;
}
