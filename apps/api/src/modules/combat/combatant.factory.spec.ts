import { createCombat } from '@rpg/engine';
import { expect, it } from 'vitest';
import { ContentService } from '../content/content.service.js';
import { CombatantFactory, type CharacterInput } from './combatant.factory.js';

const content = new ContentService().training();
const factory = new CombatantFactory();

const attributes = {
  strength: 8,
  dexterity: 13,
  constitution: 14,
  intelligence: 11,
  wisdom: 17,
  charisma: 10,
};
const cleric: CharacterInput = {
  id: 'hero',
  classId: 'cleric',
  partySlot: 0,
  name: 'Luz',
  level: 1,
  maxHp: 29,
  ...attributes,
};

it('orders active characters by slot, includes slot zero and ignores reserve classes', () => {
  const fighter = { ...cleric, id: 'friend', classId: 'fighter', partySlot: 4 };
  const reserve = { ...cleric, id: 'reserve', classId: 'unknown', partySlot: null };
  const characters = Object.freeze([
    Object.freeze(fighter),
    Object.freeze(reserve),
    Object.freeze({ ...cleric }),
  ]);
  const actors = factory.build(characters, content);
  expect(actors.map((actor) => actor.id)).toEqual(['p1', 'p2', 'e1', 'e2']);
  expect(actors[0]).toEqual({
    id: 'p1',
    source: { type: 'CHARACTER', characterId: 'hero', classId: 'cleric' },
    side: 'PLAYER',
    name: 'Luz',
    level: 1,
    maxHp: 29,
    currentHp: 29,
    armorClass: 15,
    attributes,
    abilities: ['sword-strike', 'heal', 'protect'],
    savingThrowProficiencies: ['wisdom', 'charisma'],
    resources: { spell_slot_1: { current: 2, max: 2 } },
  });
  expect(actors[1]).toMatchObject({
    source: { type: 'CHARACTER', characterId: 'friend', classId: 'fighter' },
    armorClass: 16,
    resources: {},
  });
  expect(characters.map((character) => character.partySlot)).toEqual([4, null, 0]);
  expect(createCombat(actors, { abilities: content.abilities, dice: { roll: () => 10 } }).ok).toBe(
    true,
  );
});

it('initializes all spell slots independently across characters and training runs', () => {
  const wizard = { ...cleric, classId: 'wizard', id: 'ally', partySlot: 1 };
  const [first, second] = factory.build([cleric, wizard], content);
  first.resources['spell_slot_1'].current = 0;
  first.abilities.pop();
  first.attributes.wisdom = 1;
  expect(second).toMatchObject({
    armorClass: 12,
    abilities: ['fire-bolt', 'arcane-blast'],
    resources: { spell_slot_1: { current: 2, max: 2 } },
  });
  const [fresh] = factory.build([cleric], content);
  expect(fresh.resources['spell_slot_1'].current).toBe(2);
  expect(fresh.abilities).toEqual(['sword-strike', 'heal', 'protect']);
  expect(fresh.attributes).toEqual(attributes);
  expect(cleric.wisdom).toBe(17);
});

it('creates independent goblins from the same enemy definition', () => {
  const [, first, second] = factory.build([cleric], content);
  expect(first).toMatchObject({
    id: 'e1',
    side: 'ENEMY',
    name: 'Goblin 1',
    source: { type: 'ENEMY', enemyId: 'goblin' },
    currentHp: 7,
    maxHp: 7,
    armorClass: 13,
    abilities: ['bite'],
  });
  first.attributes.dexterity = 3;
  first.abilities.pop();
  expect(second).toMatchObject({
    id: 'e2',
    name: 'Goblin 2',
    source: first.source,
    attributes: { dexterity: 14 },
    abilities: ['bite'],
  });
  expect(content.enemies['goblin'].attributes.dexterity).toBe(14);
});

it('rejects a party without active participants', () => {
  expect(() => factory.build([{ ...cleric, partySlot: null }], content)).toThrow(
    expect.objectContaining({ status: 422, response: { code: 'PARTY_NOT_READY' } }),
  );
});

it('aborts on an unknown class or enemy instead of returning partial participants', () => {
  const missing = expect.objectContaining({ status: 500, response: { code: 'CONTENT_NOT_FOUND' } });
  expect(() =>
    factory.build([cleric, { ...cleric, classId: 'unknown', partySlot: 1 }], content),
  ).toThrow(missing);
  expect(() => factory.build([cleric], { ...content, enemies: {} })).toThrow(missing);
});

it.each(['fighter', 'cleric', 'wizard'])(
  'starts a new level two %s fully restored before rolling',
  (classId) => {
    const [actor] = factory.build([{ ...cleric, level: 2, classId }], content);
    expect(actor).toMatchObject({
      level: 2,
      maxHp: 29,
      currentHp: 29,
      attributes,
      abilities: content.classes[classId].abilities,
    });
    expect(actor.resources).toEqual(
      classId === 'fighter' ? {} : { spell_slot_1: { current: 3, max: 3 } },
    );
  },
);

it('rejects a persistent level beyond the playable cap', () => {
  expect(() => factory.build([{ ...cleric, level: 4 }], content)).toThrow(
    'UNSUPPORTED_PROGRESSION_LEVEL',
  );
});
