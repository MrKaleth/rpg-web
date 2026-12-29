import { Logger } from '@nestjs/common';
import {
  advanceCombat,
  combatSnapshotSchema,
  createCombat,
  executeAction,
  type CombatResult,
} from '@rpg/engine';
import { expect, it, vi } from 'vitest';
import { ContentService } from '../content/content.service.js';
import { CombatMapper } from './combat.mapper.js';
import { CombatantFactory } from './combatant.factory.js';

function unwrap(result: CombatResult) {
  if (!result.ok) throw new Error(result.error.code);
  return result;
}

function start(rolls: number[]) {
  const content = new ContentService().training();
  const context = {
    abilities: content.abilities,
    dice: {
      roll: () => {
        const value = rolls.shift();
        if (value === undefined) throw new Error('Unexpected dice roll');
        return value;
      },
    },
  };
  const cleric = {
    id: 'persistent-cleric',
    name: 'Lyra',
    classId: 'cleric',
    partySlot: 0,
    level: 1,
    maxHp: 10,
    strength: 10,
    dexterity: 12,
    constitution: 14,
    intelligence: 10,
    wisdom: 16,
    charisma: 13,
  };
  const wizard = {
    ...cleric,
    id: 'persistent-wizard',
    name: 'Aldren',
    classId: 'wizard',
    partySlot: 1,
    intelligence: 16,
    maxHp: 8,
  };
  const inputs = new CombatantFactory().build([cleric, wizard], content);
  const initial = unwrap(createCombat(inputs, context));
  const turn = unwrap(advanceCombat(initial.state, context));
  return {
    status: 'ACTIVE' as const,
    adventure: {
      adventureId: 'training-ground',
      adventureName: 'Campo de entrenamiento',
      adventureType: 'TRAINING' as const,
      encounterIndex: 0,
      totalEncounters: 1,
      runPhase: 'IN_COMBAT' as const,
      isLastCombat: true,
    },
    combatId: 'combat-id',
    adventureRunId: 'adventure-id',
    version: 0,
    encounter: content.encounter,
    context,
    snapshot: combatSnapshotSchema.parse(turn.state),
    events: [...initial.events, ...turn.events],
  };
}

it('projects only public encounter and combatant data, ordered events and legal enriched actions', () => {
  const input = start([20, 15, 5, 1]);
  const dto = CombatMapper.toResponse(input);
  expect(dto).toMatchObject({
    combatId: 'combat-id',
    adventureRunId: 'adventure-id',
    version: 0,
    status: 'ACTIVE',
    state: {
      round: 1,
      phase: 'AWAITING_ACTION',
      activeCombatantId: 'p1',
      turnIndex: 0,
      initiativeOrder: ['p1', 'p2', 'e1', 'e2'],
      outcome: null,
    },
  });
  expect(dto.encounter).toEqual({ id: 'goblin-patrol', name: 'Patrulla de goblins' });
  expect(dto.state.combatants['p1']).toEqual({
    id: 'p1',
    source: { type: 'CHARACTER', classId: 'cleric' },
    side: 'PLAYER',
    name: 'Lyra',
    level: 1,
    initiative: 21,
    currentHp: 10,
    maxHp: 10,
    effectiveArmorClass: 15,
    resources: { spell_slot_1: { current: 2, max: 2 } },
    effects: [],
  });
  expect(dto.state.combatants['e1'].source).toEqual({ type: 'ENEMY', enemyId: 'goblin' });
  expect(dto.state.combatants['e1']).not.toHaveProperty('abilities');
  expect(dto.state).not.toHaveProperty('schemaVersion');
  expect(dto).not.toHaveProperty('context');
  expect(dto).not.toHaveProperty('snapshot');
  expect(dto.events).toEqual(input.events);
  expect(dto.availableActions.at(-1)).toEqual({ type: 'END_TURN' });
  const heals = dto.availableActions.filter(
    (a) => a.type === 'USE_ABILITY' && a.abilityId === 'heal',
  );
  const ability = {
    name: 'Curación',
    description: input.context.abilities['heal'].description,
    category: 'SPELL',
    targeting: 'SINGLE_ALLY',
    actionCost: 'ACTION',
    resourceCost: { resourceId: 'spell_slot_1', amount: 1 },
  };
  expect(heals).toEqual(
    ['p1', 'p2'].map((id) => ({
      type: 'USE_ABILITY',
      abilityId: 'heal',
      targetIds: [id],
      ability,
    })),
  );
});

it('reports effective AC and hides bookkeeping fields from both state and events', () => {
  const input = start([20, 15, 5, 1]);
  const cast = unwrap(
    executeAction(
      input.snapshot,
      {
        type: 'USE_ABILITY',
        actorId: 'p1',
        abilityId: 'protect',
        targetIds: ['p2'],
      },
      input.context,
    ),
  );
  const next = unwrap(advanceCombat(cast.state, input.context));
  const dto = CombatMapper.toResponse({
    ...input,
    version: 1,
    snapshot: combatSnapshotSchema.parse(next.state),
    events: [...cast.events, ...next.events],
  });
  expect(dto.state.activeCombatantId).toBe('p2');
  expect(dto.state.combatants['p2']).toMatchObject({
    effectiveArmorClass: 14,
    effects: [{ abilityId: 'protect', stat: 'ARMOR_CLASS', value: 2, remainingTurns: 2 }],
  });
  expect(dto.events.map((event) => event.type)).toEqual([
    'ABILITY_USED',
    'EFFECT_APPLIED',
    'TURN_ENDED',
    'TURN_STARTED',
  ]);
  expect(JSON.stringify(dto)).not.toContain('skipNextEnd');
  expect(dto.availableActions).toContainEqual(
    expect.objectContaining({ abilityId: 'arcane-blast', targetIds: [] }),
  );
});

it('returns no active participant or available actions after the final blow', () => {
  const input = start([15, 20, 5, 1, 2, 2, 6, 6]);
  const blast = unwrap(
    executeAction(
      input.snapshot,
      {
        type: 'USE_ABILITY',
        actorId: 'p2',
        abilityId: 'arcane-blast',
        targetIds: [],
      },
      input.context,
    ),
  );
  const dto = CombatMapper.toResponse({
    ...input,
    version: 1,
    snapshot: combatSnapshotSchema.parse(blast.state),
    events: blast.events,
    status: 'VICTORY',
    adventure: { ...input.adventure, runPhase: 'COMPLETED' },
  });
  expect(dto).toMatchObject({
    status: 'VICTORY',
    state: { phase: 'FINISHED', activeCombatantId: null, outcome: 'VICTORY' },
    availableActions: [],
  });
  expect(dto.events.at(-1)).toEqual({ type: 'COMBAT_ENDED', outcome: 'VICTORY' });
});

it('rejects an active snapshot with an incompatible catalog and logs only the combat reference', () => {
  const input = start([20, 15, 5, 1]);
  const logger = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  try {
    expect(() =>
      CombatMapper.toResponse({ ...input, context: { ...input.context, abilities: {} } }),
    ).toThrow(
      expect.objectContaining({ status: 500, response: { code: 'INVALID_COMBAT_SNAPSHOT' } }),
    );
    expect(logger).toHaveBeenCalledWith(expect.stringContaining(input.combatId), CombatMapper.name);
    expect(JSON.stringify(logger.mock.calls)).not.toContain('persistent-cleric');
  } finally {
    logger.mockRestore();
  }
});
