import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { devCharacters } from '../../../prisma/development-data.js';
import { encounterFixture, runFixture } from '../../../test/adventure-run.fixture.js';
import * as combatState from '../combat/combat-state.js';
import { openEncounter, openedEncounter } from '../combat/encounter.js';
import { resolveTurn } from '../combat/combat-state.js';
import { ContentService } from '../content/content.service.js';
import { encounterStatus, inspectRun } from './adventure-state.js';
import { AdventureMapper } from './adventure.mapper.js';

const content = new ContentService();
const adventure = content.adventure('goblin-hideout');

function failure(code = 'INVALID_COMBAT_SNAPSHOT', status = 500) {
  return expect.objectContaining({ status, response: { code } });
}

beforeEach(() => {
  vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('inspectRun', () => {
  it.each([
    ['ACTIVE', ['ACTIVE'], 'IN_COMBAT'],
    ['ACTIVE', ['VICTORY'], 'BETWEEN_ENCOUNTERS'],
    ['ACTIVE', ['VICTORY', 'ACTIVE'], 'IN_COMBAT'],
    ['COMPLETED', ['VICTORY', 'VICTORY'], 'COMPLETED'],
    ['FAILED', ['DEFEAT'], 'FAILED'],
    ['FAILED', ['VICTORY', 'DEFEAT'], 'FAILED'],
    ['ABANDONED', ['ABANDONED'], 'ABANDONED'],
    ['ABANDONED', ['VICTORY', 'ABANDONED'], 'ABANDONED'],
    ['ABANDONED', ['VICTORY'], 'ABANDONED'],
  ] as const)('maps %s with %j to %s', (status, history, phase) => {
    const record = runFixture(status, ...history);
    const before = structuredClone(record);
    const run = inspectRun(record, content);
    expect(run.runPhase).toBe(phase);
    expect(run.combats.map((c) => c.status)).toEqual(history);
    expect(run.last).toEqual(record.combats.at(-1));
    expect(record).toEqual(before);
  });

  it.each([
    ['ACTIVE', []],
    ['ACTIVE', ['DEFEAT']],
    ['ACTIVE', ['ABANDONED']],
    ['ACTIVE', ['VICTORY', 'VICTORY']],
    ['ACTIVE', ['ACTIVE', 'ACTIVE']],
    ['ACTIVE', ['ABANDONED', 'ACTIVE']],
    ['ACTIVE', ['DEFEAT', 'ACTIVE']],
    ['COMPLETED', ['VICTORY']],
    ['COMPLETED', ['VICTORY', 'ACTIVE']],
    ['FAILED', ['VICTORY']],
    ['ABANDONED', ['ACTIVE']],
    ['ABANDONED', ['DEFEAT']],
    ['ABANDONED', ['VICTORY', 'VICTORY']],
  ] as const)('refuses %s with %j', (status, history) => {
    expect(() => inspectRun(runFixture(status, ...history), content)).toThrow(failure());
  });

  it.each([
    ['ACTIVE', 'VICTORY'],
    ['VICTORY', 'ACTIVE'],
    ['DEFEAT', 'VICTORY'],
    ['ABANDONED', 'DEFEAT'],
  ] as const)('rejects a %s row with a %s snapshot', (status, snapshotStatus) => {
    const record = runFixture(
      status === 'DEFEAT' ? 'FAILED' : status === 'ABANDONED' ? 'ABANDONED' : 'ACTIVE',
      status,
    );
    record.combats[0].snapshot = encounterFixture(snapshotStatus, 0).snapshot;
    expect(() => inspectRun(record, content)).toThrow(failure());
  });

  it('pins historical content and reports missing versions without disclosing snapshots', () => {
    const record = runFixture('ACTIVE', 'VICTORY', 'ACTIVE');
    record.contentVersion = '0.0.0';
    expect(() => inspectRun(record, content)).toThrow(failure('CONTENT_VERSION_NOT_FOUND'));
    expect(Logger.error).toHaveBeenCalledWith(expect.stringContaining('combat-1'), 'CombatService');
    record.adventureId = 'unknown';
    expect(() => inspectRun(record, content)).toThrow(failure('CONTENT_NOT_FOUND'));
  });

  it.each([
    'index',
    'order',
    'encounter',
    'version',
    'duplicate',
    'dates',
    'outside party',
    'duplicate character',
    'reserve substitution',
    'attributes',
    'enemy',
    'enemy profile',
    'abilities',
    'capacity',
    'effect',
  ])('refuses inconsistent %s', (problem) => {
    const record = runFixture('ACTIVE', 'VICTORY', 'ACTIVE');
    const [first, last] = record.combats;
    const actors = last.snapshot.combatants;
    switch (problem) {
      case 'index':
        last.encounterIndex = 2;
        break;
      case 'order':
        record.combats.reverse();
        break;
      case 'encounter':
        first.encounterId = last.encounterId;
        break;
      case 'version':
        first.version = -1;
        break;
      case 'duplicate':
        last.id = first.id;
        break;
      case 'dates':
        record.finishedAt = new Date();
        break;
      case 'outside party':
        record.party.characters.pop();
        break;
      case 'duplicate character':
        for (const combat of record.combats) {
          combat.snapshot.combatants['p1'].source = {
            type: 'CHARACTER',
            characterId: devCharacters[1].id,
            classId: 'fighter',
          };
        }
        break;
      case 'reserve substitution':
        record.party.characters.push({ id: 'reserve', classId: 'fighter' });
        actors['p1'].source = { type: 'CHARACTER', characterId: 'reserve', classId: 'fighter' };
        break;
      case 'attributes':
        actors['p1'].attributes.strength++;
        break;
      case 'enemy':
        actors['e1'].source = { type: 'ENEMY', enemyId: 'goblin' };
        break;
      case 'enemy profile':
        first.snapshot.combatants['e1'].maxHp++;
        break;
      case 'abilities':
        actors['p1'].abilities = ['bite'];
        break;
      case 'capacity':
        actors['p3'].resources['spell_slot_1'].max++;
        break;
      case 'effect':
        actors['p1'].effects.push({
          id: '["p1","protect","ARMOR_CLASS"]',
          abilityId: 'protect',
          sourceId: 'p2',
          stat: 'ARMOR_CLASS',
          value: 100,
          remainingTurns: 1,
          skipNextEnd: false,
        });
        break;
    }
    expect(() => inspectRun(record, content)).toThrow(failure());
  });

  it('rejects a change of class under the same persistent character id during a run', () => {
    const record = runFixture('ACTIVE', 'VICTORY', 'ACTIVE');
    record.party.characters[0].classId = 'cleric';
    expect(() => inspectRun(record, content)).toThrow(failure());
  });

  it('uses the original members regardless of reserves, initiative and JSONB key order', () => {
    const record = runFixture('ACTIVE', 'VICTORY', 'ACTIVE');
    record.party.characters.reverse().push({ id: 'reserve', classId: 'fighter' });
    const { snapshot } = record.combats[1];
    snapshot.initiativeOrder.reverse();
    snapshot.turnIndex = snapshot.initiativeOrder.indexOf('p1');
    snapshot.combatants = Object.fromEntries(Object.entries(snapshot.combatants).reverse());
    snapshot.combatants['p1'].currentHp = 6;
    const result = inspectRun(record, content);
    expect(result.players.map((player) => player.source.characterId)).toEqual(
      devCharacters.map(({ id }) => id),
    );
    expect(result.players[0].currentHp).toBe(6);
  });
});

describe('AdventureMapper', () => {
  it('projects current HP, spent resources and the next encounter without leaking private state', () => {
    const record = runFixture('ACTIVE', 'VICTORY');
    const party = record.combats[0].snapshot.combatants;
    party['p1'].currentHp = 6;
    party['p2'].currentHp = 7;
    party['p2'].resources['spell_slot_1'].current = 1;
    party['p3'].currentHp = 0;
    party['p3'].resources['spell_slot_1'].current = 0;
    const run = inspectRun(record, content);
    const before = structuredClone(run.last.snapshot);
    const response = AdventureMapper.toResponse(run);
    expect(response).toEqual({
      id: 'run',
      adventureId: 'goblin-hideout',
      name: adventure.name,
      type: 'ADVENTURE',
      contentVersion: '1.0.0',
      rewardPreview: null,
      grantedRewards: null,
      status: 'ACTIVE',
      runPhase: 'BETWEEN_ENCOUNTERS',
      totalEncounters: 2,
      completedEncounters: 1,
      activeCombatId: null,
      lastCombat: {
        id: 'combat-0',
        status: 'VICTORY',
        version: 3,
        encounterIndex: 0,
        encounterId: 'goblin-patrol',
        name: adventure.encounters[0].name,
      },
      nextEncounter: { id: 'goblin-chief', name: adventure.encounters[1].name },
      operations: ['CONTINUE', 'ABANDON'],
      startedAt: record.startedAt.toISOString(),
      finishedAt: null,
      party: [
        {
          id: 'p1',
          name: 'Dario',
          classId: 'fighter',
          currentHp: 6,
          maxHp: 12,
          nextHp: 6,
          resources: {},
        },
        {
          id: 'p2',
          name: 'Lyra',
          classId: 'cleric',
          currentHp: 7,
          maxHp: 10,
          nextHp: 7,
          resources: { spell_slot_1: { current: 1, max: 2 } },
        },
        {
          id: 'p3',
          name: 'Aldren',
          classId: 'wizard',
          currentHp: 0,
          maxHp: 8,
          nextHp: 1,
          resources: { spell_slot_1: { current: 0, max: 2 } },
        },
      ],
    });
    response.party[1].resources['spell_slot_1'].current = 0;
    expect(run.last.snapshot).toEqual(before);
  });

  it.each([
    ['COMPLETED', ['VICTORY', 'VICTORY'], 2],
    ['FAILED', ['VICTORY', 'DEFEAT'], 1],
    ['ABANDONED', ['VICTORY'], 1],
    ['ABANDONED', ['ABANDONED'], 0],
  ] as const)('shows only the result for %s after %j', (status, history, completedEncounters) => {
    const record = runFixture(status, ...history);
    const response = AdventureMapper.toResponse(inspectRun(record, content));
    expect(response).toMatchObject({
      runPhase: status,
      activeCombatId: null,
      nextEncounter: null,
      completedEncounters,
      finishedAt: record.finishedAt?.toISOString(),
      operations: ['VIEW_RESULT'],
    });
    expect(response.party.every((member) => member.nextHp === null)).toBe(true);
  });

  it('offers resume and abandonment during training and completes on its first victory', () => {
    const record = runFixture('ACTIVE', 'ACTIVE');
    record.adventureId = 'training-ground';
    const run = inspectRun(record, content);
    expect(AdventureMapper.toResponse(run)).toMatchObject({
      activeCombatId: 'combat-0',
      nextEncounter: null,
      operations: ['RESUME_COMBAT', 'ABANDON'],
      totalEncounters: 1,
      completedEncounters: 0,
      type: 'TRAINING',
    });
    expect(encounterStatus(encounterFixture('VICTORY', 0).snapshot, 0, 1)).toEqual({
      status: 'VICTORY',
      runStatus: 'COMPLETED',
      runPhase: 'COMPLETED',
    });
  });
});

describe('resolveTurn', () => {
  it.each([
    ['INVALID_COMBAT_STATE', undefined, 'PARTY_NOT_READY', 422],
    ['INVALID_COMBAT_STATE', 'previous', 'INVALID_COMBAT_SNAPSHOT', 500],
    ['MAX_ADVANCE_STEPS_EXCEEDED', 'previous', 'MAX_ADVANCE_STEPS_EXCEEDED', 500],
  ] as const)('classifies %s with previous combat %s', (code, previous, expected, status) => {
    const context = { abilities: adventure.abilities, dice: { roll: vi.fn() } };
    expect(() => resolveTurn(() => ({ ok: false, error: { code } }), context, previous)).toThrow(
      failure(expected, status),
    );
    expect(context.dice.roll).not.toHaveBeenCalled();
  });
});

describe('an automatic final victory during encounter opening', () => {
  it.each([0, 1])(
    'prepares the reward at index %i and presents only a persisted receipt',
    (index) => {
      const definition = { ...adventure, encounters: adventure.encounters.slice(0, index + 1) };
      const pinned = new ContentService();
      vi.spyOn(pinned, 'adventure').mockReturnValue(definition);
      const dice = { roll: vi.fn() };
      const history =
        index === 0
          ? runFixture('COMPLETED', 'VICTORY')
          : runFixture('COMPLETED', 'VICTORY', 'VICTORY');
      const snapshot = history.combats[index].snapshot;
      snapshot.combatants['p2'].currentHp = 0;
      vi.spyOn(combatState, 'resolveTurn').mockReturnValue({
        snapshot,
        events: [{ type: 'COMBAT_ENDED', outcome: 'VICTORY' }],
      });
      const { write, events } = openEncounter(
        definition,
        index,
        [],
        dice,
        index ? 'combat-0' : undefined,
      );
      const entries = devCharacters.map(({ id, name }) => ({
        characterId: id,
        characterName: name,
        xp: 100,
      }));
      expect(write).toMatchObject({
        status: 'VICTORY',
        runStatus: 'COMPLETED',
        reward: { gold: 25, experienceGrants: { schemaVersion: 1, entries } },
      });
      const missing = { ...history, contentVersion: definition.contentVersion };
      expect(() => openedEncounter(missing, pinned, dice, events)).toThrow(
        failure('REWARD_STATE_INCONSISTENT'),
      );
      const grantedAt = new Date(5000);
      const saved = {
        ...missing,
        reward: { gold: 25, experienceGrants: { schemaVersion: 1, entries }, grantedAt },
      };
      const { run, combat } = openedEncounter(saved, pinned, dice, events);
      expect(run.grantedRewards).toEqual({
        gold: 25,
        experienceGrants: entries,
        grantedAt: grantedAt.toISOString(),
      });
      expect(combat.events).toEqual(events);
      expect(combat).not.toHaveProperty('grantedRewards');
      expect(combat).not.toHaveProperty('definition');
    },
  );
  it('uses the historical snapshot after former participants leave the group', () => {
    const history = runFixture('COMPLETED', 'VICTORY', 'VICTORY');
    const entries = devCharacters.map(({ id, name }) => ({
      characterId: id,
      characterName: name,
      xp: 100,
    }));
    const saved = {
      ...history,
      party: { characters: [] },
      contentVersion: adventure.contentVersion,
      reward: {
        gold: 25,
        experienceGrants: { schemaVersion: 1, entries },
        grantedAt: new Date(10000),
      },
    };
    expect(inspectRun(saved, content).grantedRewards?.experienceGrants).toEqual(entries);
    entries[1].characterName = 'Changed';
    expect(() => inspectRun(saved, content)).toThrow(failure('REWARD_STATE_INCONSISTENT'));
  });
});
