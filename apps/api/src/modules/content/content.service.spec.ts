import { expect, it } from 'vitest';
import { ContentService, definition, validateContent } from './content.service.js';

const content = new ContentService();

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
