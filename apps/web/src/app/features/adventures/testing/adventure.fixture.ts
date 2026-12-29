import { combatFixture, COMBAT_ID } from '../../combat/testing/combat.fixture';
import type {
  AdventureDto,
  AdventureRunResponseDto,
  EncounterResponseDto,
  RunPhase,
  RunOperation,
} from '../models/adventure.model';

export const RUN_ID = '68245cb4-91ee-488f-8ab7-e1a379ead0ff';
export const SECOND_COMBAT_ID = '50f3d9b7-118c-4624-bd70-9d95b3a86108';
const patrol = { id: 'goblin-patrol', name: 'Patrulla de goblins' };
const chief = { id: 'goblin-chief', name: 'El jefe de la guarida' };

function freeze<T extends object>(value: T): T {
  for (const item of Object.values(value)) {
    if (item && typeof item === 'object' && !Object.isFrozen(item)) freeze(item);
  }
  return Object.freeze(value);
}

export function adventureFixture(): AdventureDto {
  return freeze<AdventureDto>({
    adventureId: 'goblin-hideout',
    name: 'La guarida de los goblins',
    type: 'ADVENTURE',
    rewardPreview: { gold: 25, xpPerCharacter: 100 },
    description: 'Supera la patrulla y derrota al jefe de la guarida.',
    totalEncounters: 2,
  });
}

export function trainingFixture(): AdventureDto {
  return freeze<AdventureDto>({
    adventureId: 'training-ground',
    name: 'Campo de entrenamiento',
    type: 'TRAINING',
    rewardPreview: null,
    description: 'Practica las habilidades de tu grupo en un combate contra dos goblins.',
    totalEncounters: 1,
  });
}

const operations: Record<RunPhase, RunOperation[]> = {
  IN_COMBAT: ['RESUME_COMBAT', 'ABANDON'],
  BETWEEN_ENCOUNTERS: ['CONTINUE', 'ABANDON'],
  COMPLETED: ['VIEW_RESULT'],
  FAILED: ['VIEW_RESULT'],
  ABANDONED: ['VIEW_RESULT'],
};

export function runFixture(phase: RunPhase = 'IN_COMBAT'): AdventureRunResponseDto {
  const { adventureId, name, type, totalEncounters, rewardPreview } = adventureFixture();
  const between = phase === 'BETWEEN_ENCOUNTERS';
  const ended = phase === 'COMPLETED' || phase === 'FAILED';
  const defeated = phase === 'FAILED';
  const encounter = ended ? chief : patrol;
  const statuses: Record<RunPhase, AdventureRunResponseDto['lastCombat']['status']> = {
    IN_COMBAT: 'ACTIVE',
    BETWEEN_ENCOUNTERS: 'VICTORY',
    COMPLETED: 'VICTORY',
    FAILED: 'DEFEAT',
    ABANDONED: 'ABANDONED',
  };
  return freeze<AdventureRunResponseDto>({
    id: RUN_ID,
    adventureId,
    name,
    type,
    totalEncounters,
    contentVersion: '1.1.0',
    rewardPreview,
    grantedRewards:
      phase === 'COMPLETED'
        ? {
            gold: 25,
            grantedAt: '2026-12-29T14:01:00.000Z',
            experienceGrants: [
              {
                characterId: 'fdfe9881-f55f-4cc2-af6b-1ef57948ae74',
                characterName: 'Dario',
                xp: 100,
              },
              {
                characterId: 'c0a2cca0-08f5-4b82-99a8-7784de12faf0',
                characterName: 'Lyra',
                xp: 100,
              },
              {
                characterId: '7128d617-64cc-466e-94d9-0261d02cc14a',
                characterName: 'Aldren',
                xp: 100,
              },
            ],
          }
        : null,
    status: between || phase === 'IN_COMBAT' ? 'ACTIVE' : phase,
    runPhase: phase,
    completedEncounters: phase === 'COMPLETED' ? 2 : between || defeated ? 1 : 0,
    activeCombatId: phase === 'IN_COMBAT' ? COMBAT_ID : null,
    lastCombat: {
      id: ended ? SECOND_COMBAT_ID : COMBAT_ID,
      status: statuses[phase],
      encounterIndex: ended ? 1 : 0,
      encounterId: encounter.id,
      name: encounter.name,
      version: phase === 'IN_COMBAT' ? 0 : between ? 6 : 1,
    },
    nextEncounter: between ? chief : null,
    party: [
      {
        id: 'p1',
        name: 'Dario',
        classId: 'fighter',
        currentHp: defeated ? 0 : between ? 6 : 12,
        maxHp: 12,
        nextHp: between ? 6 : null,
        resources: {},
      },
      {
        id: 'p2',
        name: 'Lyra',
        classId: 'cleric',
        currentHp: defeated ? 0 : between ? 7 : 10,
        maxHp: 10,
        nextHp: between ? 7 : null,
        resources: { spell_slot_1: { current: between ? 1 : 2, max: 2 } },
      },
      {
        id: 'p3',
        name: 'Aldren',
        classId: 'wizard',
        currentHp: defeated || between ? 0 : 8,
        maxHp: 8,
        nextHp: between ? 1 : null,
        resources: { spell_slot_1: { current: between ? 0 : 2, max: 2 } },
      },
    ],
    operations: operations[phase],
    startedAt: '2026-12-29T14:00:00.000Z',
    finishedAt: ended || phase === 'ABANDONED' ? '2026-12-29T14:01:00.000Z' : null,
  });
}

export function encounterFixture(index: 0 | 1 = 0): EncounterResponseDto {
  const active = runFixture();
  const encounter = index === 0 ? patrol : chief;
  const combatId = index === 0 ? COMBAT_ID : SECOND_COMBAT_ID;
  const run: AdventureRunResponseDto = {
    ...active,
    completedEncounters: index,
    activeCombatId: combatId,
    lastCombat: {
      ...active.lastCombat,
      id: combatId,
      encounterIndex: index,
      encounterId: encounter.id,
      name: encounter.name,
    },
    party:
      index === 0
        ? active.party
        : runFixture('BETWEEN_ENCOUNTERS').party.map((member) => ({
            ...member,
            currentHp: member.nextHp ?? member.currentHp,
            nextHp: null,
          })),
  };
  const combat = combatFixture({
    combatId,
    adventureRunId: run.id,
    adventureId: run.adventureId,
    adventureName: run.name,
    adventureType: run.type,
    encounter,
    encounterIndex: index,
    totalEncounters: 2,
    runPhase: run.runPhase,
    isLastCombat: true,
    events: [
      { type: 'INITIATIVE_ROLLED', actorId: 'p1', roll: 11, modifier: 1, total: 12 },
      { type: 'INITIATIVE_ROLLED', actorId: 'p2', roll: 17, modifier: 1, total: 18 },
      { type: 'INITIATIVE_ROLLED', actorId: 'p3', roll: 12, modifier: 2, total: 14 },
      { type: 'INITIATIVE_ROLLED', actorId: 'e1', roll: 14, modifier: 2, total: 16 },
      { type: 'INITIATIVE_ROLLED', actorId: 'e2', roll: 7, modifier: 2, total: 9 },
      { type: 'ROUND_STARTED', round: 1 },
      { type: 'TURN_STARTED', actorId: 'p2', round: 1 },
    ],
  });
  const units = combat.state.combatants;
  for (const hero of run.party) {
    units[hero.id].currentHp = hero.currentHp;
    units[hero.id].resources = hero.resources;
  }
  if (index === 1) {
    units['e1'] = {
      ...units['e1'],
      source: { type: 'ENEMY', enemyId: 'goblin-chief' },
      name: 'Jefe goblin 1',
      currentHp: 14,
      maxHp: 14,
      effectiveArmorClass: 14,
    };
  }
  return freeze({ run, combat });
}
