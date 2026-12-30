import { expect, it } from 'vitest';
import { devCharacters } from '../../../prisma/development-data.js';
import { classPreview, createProtagonist } from './protagonist.factory.js';

it.each([
  ['fighter', 'Guerrero', 12, {}],
  ['cleric', 'Clérigo', 10, { spell_slot_1: 2 }],
  ['wizard', 'Mago', 8, { spell_slot_1: 2 }],
] as const)(
  'builds the initial %s sheet independently of any saved party',
  (classId, name, maxHp, resourceLimits) => {
    const reference = devCharacters.find((character) => character.classId === classId);
    if (!reference) throw new Error('Missing reference');
    const { strength, dexterity, constitution, intelligence, wisdom, charisma } = reference;
    const attributes = { strength, dexterity, constitution, intelligence, wisdom, charisma };
    expect(reference.maxHp).toBe(maxHp);
    const preview = classPreview(classId);
    expect(preview).toStrictEqual({
      classId,
      name,
      description: expect.stringMatching(/\S/),
      maxHp,
      attributes,
      resourceLimits,
    });
    const input = Object.freeze({ classId, name: 'Iria' });
    const sheet = createProtagonist(input);
    expect(sheet).toStrictEqual({
      ...attributes,
      classId,
      name: 'Iria',
      level: 1,
      experience: 0,
      maxHp,
      isProtagonist: true,
      protagonistOrdinal: 1,
      partySlot: 0,
      companionId: null,
    });
    preview.attributes.strength = 1;
    expect(classPreview(classId).attributes).toStrictEqual(attributes);
    expect(createProtagonist(input)).toStrictEqual(sheet);
  },
);
