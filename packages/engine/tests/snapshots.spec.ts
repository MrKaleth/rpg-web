import { describe, expect, it } from 'vitest';
import {
  advanceCombat,
  combatSnapshotSchema,
  type CombatSnapshot,
  type CombatState,
} from '../src/index.js';
import { dario, goblin, lyra } from './fixtures/combat.js';
import { start, unwrap, use } from './helpers/combat.js';

function decision() {
  const { state, context } = start([lyra, dario, goblin()], [20, 15, 4]);
  const protection = use(state, context, 'protect', 'dario');
  return unwrap(advanceCombat(protection.state, context)).state;
}

function victory() {
  const { state, context } = start([dario, goblin()], [20, 4, 12, 4]);
  return use(state, context, 'slash', 'goblin').state;
}

function roundTrip(state: CombatState): CombatSnapshot {
  const json: unknown = JSON.parse(JSON.stringify(state));
  const parsed = combatSnapshotSchema.safeParse(json);
  if (!parsed.success) throw parsed.error;
  expect(parsed.data).toStrictEqual(state);
  return parsed.data;
}

function reject(data: unknown) {
  expect(combatSnapshotSchema.safeParse(data).success).toBe(false);
}

describe('persistable snapshots', () => {
  it('round-trips an active decision, including effects and exhausted resources', () => {
    const state = decision();
    state.combatants['lyra'].resources['spell_slot_1'].current = 0;
    const snapshot = roundTrip(state);
    expect(snapshot).toMatchObject({ schemaVersion: 1, phase: 'AWAITING_ACTION', outcome: null });
    expect(snapshot.combatants['dario'].effects).toHaveLength(1);
  });

  it('round-trips both terminal outcomes', () => {
    expect(roundTrip(victory())).toMatchObject({ phase: 'FINISHED', outcome: 'VICTORY' });
    const { state } = start([{ ...dario, currentHp: 1 }, goblin()], [5, 17, 18, 3]);
    expect(roundTrip(state)).toMatchObject({ phase: 'FINISHED', outcome: 'DEFEAT' });
  });

  it.each(['TURN_START', 'RESOLVING_ACTION', 'TURN_END', 'UNKNOWN'])(
    'rejects the non-persistable phase %s',
    (phase) => reject({ ...decision(), phase }),
  );

  it.each([
    { schemaVersion: 2 },
    { schemaVersion: '1' },
    { schemaVersion: undefined },
    { round: 0 },
    { round: 1.5 },
    { round: Infinity },
    { combatants: [] },
    { outcome: 'DRAW' },
    { outcome: 'VICTORY' },
    { version: 1 },
    { events: [] },
  ])('rejects invalid snapshot fields %j', (patch) => reject({ ...decision(), ...patch }));

  it.each([
    { id: 'mismatched-id' },
    { side: 'NEUTRAL' },
    { side: 'ENEMY' },
    { source: { type: 'CHARACTER', characterId: ' ', classId: 'fighter' } },
    { source: { ...dario.source, enemyId: 'goblin' } },
    { level: 21 },
    { proficiencyBonus: 6 },
    { attributes: { strength: 16 } },
    { attributes: { ...dario.attributes, wisdom: 0 } },
    { attributes: { ...dario.attributes, luck: 10 } },
    { currentHp: -1 },
    { currentHp: 0 },
    { currentHp: dario.maxHp + 1 },
    { currentHp: '12' },
    { maxHp: 0 },
    { armorClass: NaN },
    { savingThrowProficiencies: ['wisdom', 'wisdom'] },
    { abilities: [''] },
    { abilities: ['slash', 'slash'] },
    { effects: {} },
    { actionEconomy: { actions: -1 } },
    { actionEconomy: { actions: 0 } },
    { actionEconomy: { actions: 2 } },
    { actionEconomy: { actions: 1, bonusActions: 1 } },
    { isAlive: true },
  ])('rejects invalid combatant fields %j', (patch) => {
    const state = decision();
    Object.assign(state.combatants['dario'], patch);
    reject(state);
  });

  it.each([
    { current: -1, max: 2 },
    { current: 3, max: 2 },
    { current: 0, max: -1 },
    { current: 0.5, max: 2 },
    { current: 1, max: '2' },
    { current: 1, max: 2, cost: 1 },
  ])('rejects invalid resource values %j', (resource) => {
    const state = decision();
    Object.assign(state.combatants['lyra'].resources, { spell_slot_1: resource });
    reject(state);
  });

  it.each([
    { id: '' },
    { sourceId: 'missing' },
    { abilityId: 'slash' },
    { stat: 'UNKNOWN' },
    { value: 0 },
    { remainingTurns: 0 },
    { remainingTurns: 1.5 },
    { skipNextEnd: true },
    { durationTurns: 2 },
  ])('rejects invalid active effect fields %j', (patch) => {
    const state = decision();
    Object.assign(state.combatants['dario'].effects[0], patch);
    reject(state);
  });

  it('rejects duplicate effect IDs and stacking the same modifier from one ability', () => {
    const state = decision();
    const effects = state.combatants['dario'].effects;
    effects.push({ ...effects[0], stat: 'ATTACK_BONUS' });
    reject(state);
    effects[1] = { ...effects[0], id: 'other' };
    reject(state);
  });

  it('rejects reserved dictionary keys instead of silently dropping them from JSON', () => {
    const state = decision();
    Object.defineProperty(state.combatants, '__proto__', { value: null, enumerable: true });
    reject(JSON.parse(JSON.stringify(state)));
    const other = decision();
    Object.defineProperty(other.combatants['lyra'].resources, '__proto__', {
      value: null,
      enumerable: true,
    });
    reject(JSON.parse(JSON.stringify(other)));
  });
});

describe('consistency between snapshot fields', () => {
  it.each([
    { turnIndex: -1 },
    { turnIndex: 3 },
    { turnIndex: 1.5 },
    { initiativeOrder: ['lyra', 'dario', 'lyra'] },
    { initiativeOrder: ['lyra', 'dario', 'missing'] },
    { initiativeOrder: ['lyra', 'dario'] },
  ])('rejects invalid initiative %j', (patch) => reject({ ...decision(), ...patch }));

  it('rejects decisions requested from an enemy or granted to multiple actors', () => {
    const state = decision();
    state.combatants['goblin'].actionEconomy.actions = 1;
    reject(state);
    state.combatants['dario'].actionEconomy.actions = 0;
    state.turnIndex = 2;
    reject(state);
  });

  it('rejects an active decision after all enemies have fallen', () => {
    const state = decision();
    state.combatants['goblin'].currentHp = 0;
    reject(state);
  });

  it('requires both sides even when only one side remains conscious', () => {
    const state = victory();
    state.combatants['goblin'] = { ...state.combatants['dario'], id: 'goblin' };
    reject(state);
  });

  it('requires exactly one surviving side and the corresponding outcome when finished', () => {
    const state = victory();
    reject({ ...state, outcome: null });
    reject({ ...state, outcome: 'DEFEAT' });
    state.combatants['goblin'].currentHp = 1;
    reject(state);
    state.combatants['goblin'].currentHp = 0;
    state.combatants['dario'].currentHp = 0;
    reject(state);
  });

  it('rejects remaining actions or temporary effects after the battle', () => {
    const state = decision();
    state.combatants['goblin'].currentHp = 0;
    state.phase = 'FINISHED';
    state.outcome = 'VICTORY';
    const actor = state.combatants['dario'];
    actor.actionEconomy.actions = 0;
    reject(state);
    actor.effects = [];
    actor.actionEconomy.actions = 1;
    reject(state);
  });
});
