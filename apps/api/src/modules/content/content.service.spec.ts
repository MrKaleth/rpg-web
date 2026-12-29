import { advanceCombat, createCombat, getAvailableActions } from '@rpg/engine';
import { expect, it } from 'vitest';
import { devCharacters } from '../../../prisma/development-data.js';
import { CombatantFactory } from '../combat/combatant.factory.js';
import { ContentService, definition, validateCatalog, validateContent } from './content.service.js';

const content = new ContentService();
const hideout = content.adventure('goblin-hideout');
const original = content.adventure('goblin-hideout', '1.0.0');
const trainingGround = content.adventure('training-ground');
const invalidCatalog = expect.objectContaining({
  status: 500,
  response: { code: 'INVALID_CONTENT' },
});

it('lists each current adventure exactly once and only rewards new hideout runs', () => {
  expect(content.catalog()).toEqual([trainingGround, hideout]);
  expect(trainingGround).toMatchObject({ contentVersion: '1.0.0', rewards: null });
  expect(content.adventure('training-ground', '1.0.0')).toBe(trainingGround);
  expect(hideout).toMatchObject({
    contentVersion: '1.1.0',
    rewards: { gold: 25, xpPerCharacter: 100 },
  });
  expect(content.adventure('goblin-hideout', '1.1.0')).toBe(hideout);
  expect(content.catalog()).not.toContain(original);
});

it('preserves the historical hideout without changing the combat content of either version', () => {
  expect(original).toEqual({ ...hideout, contentVersion: '1.0.0', rewards: null });
  expect(content.encounter(original, 1)).toEqual(
    content.resolve('goblin-hideout', '1.0.0', 'goblin-chief'),
  );
  expect(Object.isFrozen(original)).toBe(true);
  expect(Object.isFrozen(original.encounters[1].enemyIds)).toBe(true);
  expect(Object.isFrozen(hideout)).toBe(true);
  expect(Object.isFrozen(hideout.rewards)).toBe(true);
  expect(Object.isFrozen(trainingGround)).toBe(true);
});

it('requires a current definition per adventure and one definition per ID and version', () => {
  expect(() => validateCatalog([hideout, trainingGround], [original])).not.toThrow();
  expect(() => validateCatalog([trainingGround, hideout, original])).toThrow(invalidCatalog);
  expect(() => validateCatalog([trainingGround], [original])).toThrow(invalidCatalog);
  expect(() => validateCatalog([hideout], [{ ...hideout, rewards: null }])).toThrow(invalidCatalog);
  expect(() => validateCatalog([hideout], [original, original])).toThrow(invalidCatalog);
  expect(() => validateCatalog([hideout], [{ ...original, contentVersion: '01.0.0' }])).toThrow(
    invalidCatalog,
  );
  expect(() => validateCatalog([hideout], [{ ...original, enemies: {} }])).toThrow(
    expect.objectContaining({ status: 500, response: { code: 'CONTENT_NOT_FOUND' } }),
  );
});

it.each([
  { gold: 0, xpPerCharacter: 0 },
  { gold: -1, xpPerCharacter: 1 },
  { gold: 1, xpPerCharacter: -1 },
  { gold: 1.5, xpPerCharacter: 1 },
  { gold: 1, xpPerCharacter: 0.5 },
  { gold: 2147483648, xpPerCharacter: 1 },
  { gold: 1, xpPerCharacter: 2147483648 },
  { gold: NaN, xpPerCharacter: 1 },
  { gold: 1, xpPerCharacter: Infinity },
  { gold: 1, xpPerCharacter: 1, extra: true },
])('rejects invalid current and historical rewards %o', (rewards) => {
  expect(() => validateCatalog([{ ...hideout, rewards }])).toThrow(invalidCatalog);
  expect(() => validateCatalog([hideout], [{ ...original, rewards }])).toThrow(invalidCatalog);
});

it('requires explicit null for absent rewards and rejects rewards for training', () => {
  const missing = { ...original };
  Reflect.deleteProperty(missing, 'rewards');
  expect(() => validateCatalog([missing])).toThrow(invalidCatalog);
  expect(() => validateCatalog([{ ...trainingGround, rewards: hideout.rewards }])).toThrow(
    invalidCatalog,
  );
});

it.each([
  { gold: 2147483647, xpPerCharacter: 0 },
  { gold: 0, xpPerCharacter: 2147483647 },
])('accepts a single positive amount up to the PostgreSQL integer limit %o', (rewards) => {
  expect(() => validateCatalog([{ ...hideout, rewards }])).not.toThrow();
});

it('shares the patrol across immutable adventures without changing the historical training roster', () => {
  const [training, adventure] = content.catalog();
  expect(training).toMatchObject({ adventureId: 'training-ground', type: 'TRAINING' });
  expect(training.encounters).toEqual([content.training().encounter]);
  expect(adventure).toBe(hideout);
  expect(adventure).toMatchObject({ name: 'La guarida de los goblins', type: 'ADVENTURE' });
  expect(adventure.encounters[0]).toBe(training.encounters[0]);
  expect(adventure.encounters.map((entry) => entry.id)).toEqual(['goblin-patrol', 'goblin-chief']);
  expect(content.encounter(adventure, 1)).toEqual(
    content.resolve('goblin-hideout', '1.1.0', 'goblin-chief'),
  );
  expect(Object.isFrozen(content.catalog())).toBe(true);
  expect(Object.isFrozen(adventure.encounters)).toBe(true);
  expect(Object.isFrozen(adventure.enemies['goblin-chief'].attributes)).toBe(true);
  expect(content.training().enemies).not.toHaveProperty('goblin-chief');
  expect(content.training().enemies['goblin']).toMatchObject({
    maxHp: 7,
    armorClass: 13,
    attributes: { strength: 12 },
  });
});

it('distinguishes an unknown selection from missing saved content and never substitutes another version', () => {
  expect(() => content.adventure('unknown')).toThrow(
    expect.objectContaining({ status: 404, response: { code: 'ADVENTURE_NOT_FOUND' } }),
  );
  expect(() => content.adventure('goblin-hideout', '0.9.9')).toThrow(
    expect.objectContaining({ status: 500, response: { code: 'CONTENT_VERSION_NOT_FOUND' } }),
  );
  expect(() => content.adventure('training-ground', '1.1.0')).toThrow(
    expect.objectContaining({ status: 500, response: { code: 'CONTENT_VERSION_NOT_FOUND' } }),
  );
  const missing = expect.objectContaining({ status: 500, response: { code: 'CONTENT_NOT_FOUND' } });
  expect(() => content.resolve('training-ground', '1.0.0', 'goblin-chief')).toThrow(missing);
  expect(() => content.encounter(hideout, 2)).toThrow(missing);
  expect(() => content.encounter(hideout, -1)).toThrow(missing);
});

it.each([
  { adventureId: 'invalid id' },
  { contentVersion: '1.x' },
  { encounters: [] },
  { encounters: [hideout.encounters[0], hideout.encounters[0]] },
  { encounters: [{ ...hideout.encounters[1], id: '' }] },
  { encounters: [{ ...hideout.encounters[1], enemyIds: [] }] },
])('rejects invalid adventure metadata or sequence %o', (changes) => {
  expect(() => validateCatalog([{ ...hideout, ...changes }])).toThrow(
    expect.objectContaining({ status: 500, response: { code: 'INVALID_CONTENT' } }),
  );
});

it('validates unique entries and enemy and ability references beyond the first encounter', () => {
  expect(() => validateCatalog([hideout, hideout])).toThrow(
    expect.objectContaining({ response: { code: 'INVALID_CONTENT' } }),
  );
  const missing = expect.objectContaining({ response: { code: 'CONTENT_NOT_FOUND' } });
  expect(() => validateCatalog([{ ...hideout, enemies: content.training().enemies }])).toThrow(
    missing,
  );
  const brokenChief = { ...hideout.enemies['goblin-chief'], abilities: ['missing'] };
  expect(() =>
    validateCatalog([{ ...hideout, enemies: { ...hideout.enemies, 'goblin-chief': brokenChief } }]),
  ).toThrow(missing);
});

it('lets the chief win initiative, target the weakest hero and bite with the existing engine', () => {
  const second = content.encounter(hideout, 1);
  const participants = new CombatantFactory().build(devCharacters, second);
  const rolls = [15, 10, 8, 20, 1, 16, 4];
  const context = {
    abilities: second.abilities,
    dice: {
      roll: () => {
        const value = rolls.shift();
        if (value === undefined) throw new Error('Unexpected dice roll');
        return value;
      },
    },
  };
  const start = createCombat(participants, context);
  if (!start.ok) throw new Error(start.error.code);
  const turn = advanceCombat(start.state, context);
  if (!turn.ok) throw new Error(turn.error.code);
  const { combatants } = turn.state;
  expect(combatants['e1']).toMatchObject({
    source: { enemyId: 'goblin-chief' },
    currentHp: 14,
    armorClass: 14,
    initiative: 22,
  });
  expect(combatants['e2']).toMatchObject({
    source: { enemyId: 'goblin' },
    currentHp: 7,
    armorClass: 13,
  });
  expect(turn.events).toContainEqual(
    expect.objectContaining({
      type: 'ATTACK_ROLLED',
      actorId: 'e1',
      targetId: 'p3',
      abilityId: 'bite',
      modifier: 4,
      total: 20,
    }),
  );
  expect(combatants['p3'].currentHp).toBe(2);
  expect(getAvailableActions(turn.state, context)).toContainEqual({
    type: 'USE_ABILITY',
    actorId: 'p1',
    abilityId: 'sword-strike',
    targetIds: ['e1'],
  });
  expect(rolls).toEqual([]);
});

it('resolves the exact training adventure, version and encounter', () => {
  const resolved = content.resolve('training-ground', '1.0.0', 'goblin-patrol');
  expect(resolved).toEqual(content.training());
  expect(resolved.encounter).toEqual({
    id: 'goblin-patrol',
    name: 'Patrulla de goblins',
    enemyIds: ['goblin', 'goblin'],
  });
  expect(resolved.classes['fighter'].abilities).toEqual(['sword-strike']);
  expect(resolved.classes['cleric'].abilities).toEqual(['sword-strike', 'heal', 'protect']);
  expect(resolved.classes['wizard'].abilities).toEqual(['fire-bolt', 'arcane-blast']);
  expect(resolved.enemies['goblin'].abilities).toEqual(['bite']);
});

it('prevents a consumer from changing shared definitions', () => {
  const training = content.training();
  expect(Object.isFrozen(training.encounter.enemyIds)).toBe(true);
  expect(Object.isFrozen(training.classes['cleric'].resourceLimits)).toBe(true);
  expect(Object.isFrozen(training.abilities['heal'].effects[0])).toBe(true);
});

it.each([
  ['training-ground', '2.0.0', 'goblin-patrol', 'CONTENT_VERSION_NOT_FOUND'],
  ['training-ground', '1.0.0', 'missing', 'CONTENT_NOT_FOUND'],
  ['missing', '1.0.0', 'goblin-patrol', 'CONTENT_NOT_FOUND'],
])('rejects the unknown combination %s, %s and %s', (adventure, version, encounter, code) => {
  expect(() => content.resolve(adventure, version, encounter)).toThrow(
    expect.objectContaining({ status: 500, response: { code } }),
  );
});

it('rejects unknown classes and abilities, including inherited keys', () => {
  const { classes, abilities } = content.training();
  const error = expect.objectContaining({ status: 500, response: { code: 'CONTENT_NOT_FOUND' } });
  expect(() => definition(classes, 'bard')).toThrow(error);
  expect(() => definition(abilities, 'missing')).toThrow(error);
  expect(() => definition(classes, 'constructor')).toThrow(error);
});

it('detects broken enemy, ability and spell slot references before combat creation', () => {
  const training = content.training();
  const cleric = training.classes['cleric'];
  const missing = expect.objectContaining({ status: 500, response: { code: 'CONTENT_NOT_FOUND' } });
  expect(() => validateContent({ ...training, enemies: {} })).toThrow(missing);
  expect(() => validateContent({ ...training, abilities: {} })).toThrow(missing);
  expect(() =>
    validateContent({
      ...training,
      classes: { cleric: { ...cleric, resourceLimits: {} } },
    }),
  ).toThrow(missing);
});

it('detects invalid abilities and unpayable initial costs', () => {
  const training = content.training();
  const invalid = expect.objectContaining({ status: 500, response: { code: 'INVALID_CONTENT' } });
  expect(() =>
    validateContent({
      ...training,
      abilities: { ...training.abilities, heal: training.abilities['protect'] },
    }),
  ).toThrow(invalid);
  expect(() =>
    validateContent({
      ...training,
      abilities: { ...training.abilities, heal: { ...training.abilities['heal'], effects: [] } },
    }),
  ).toThrow(invalid);
  expect(() =>
    validateContent({
      ...training,
      classes: { wizard: { ...training.classes['wizard'], resourceLimits: { spell_slot_1: 0 } } },
    }),
  ).toThrow(invalid);
});
