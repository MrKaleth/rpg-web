import { describe, expect, it } from 'vitest';
import { devCharacters } from '../../../prisma/development-data.js';
import { experienceGrantsSchema, prepareReward } from './reward-plan.js';

const participants = Object.freeze(
  devCharacters.map(({ id, name }, index) =>
    Object.freeze({
      name,
      source: Object.freeze({ characterId: id }),
      currentHp: index === 1 ? 0 : 1,
    }),
  ),
);
const rewards = Object.freeze({ gold: 25, xpPerCharacter: 100 });
const entry = { characterId: devCharacters[0].id, characterName: 'Dario', xp: 100 };
const document = { schemaVersion: 1, entries: [entry] };

describe('prepareReward', () => {
  it('keeps the original order, names and full amounts including fallen characters', () => {
    const plan = prepareReward(rewards, participants);
    expect(plan).toEqual({
      gold: 25,
      experienceGrants: {
        schemaVersion: 1,
        entries: devCharacters.map(({ id, name }) => ({
          characterId: id,
          characterName: name,
          xp: 100,
        })),
      },
    });
    expect(prepareReward(rewards, participants)).toEqual(plan);
    for (const node of [
      plan,
      plan.experienceGrants,
      plan.experienceGrants.entries,
      ...plan.experienceGrants.entries,
    ])
      expect(Object.isFrozen(node)).toBe(true);
  });

  it('captures historical names independently of later changes', () => {
    const actor = { ...participants[0] };
    const plan = prepareReward(rewards, [actor]);
    actor.name = 'Otro nombre';
    expect(plan.experienceGrants.entries).toEqual([entry]);
  });

  it('keeps zeroes in a gold-only or experience-only reward', () => {
    expect(prepareReward({ gold: 0, xpPerCharacter: 1 }, participants).gold).toBe(0);
    expect(
      prepareReward({ gold: 1, xpPerCharacter: 0 }, participants).experienceGrants.entries.map(
        (e) => e.xp,
      ),
    ).toEqual([0, 0, 0]);
  });

  it('rejects empty rosters, duplicates and invalid amounts', () => {
    expect(() => prepareReward(rewards, [])).toThrow();
    expect(() => prepareReward(rewards, [participants[1], participants[1]])).toThrow();
    for (const invalid of [-1, 0.2, 2 ** 31, NaN, Infinity]) {
      expect(() => prepareReward({ ...rewards, gold: invalid }, participants)).toThrow();
      expect(() => prepareReward({ ...rewards, xpPerCharacter: invalid }, participants)).toThrow();
    }
    expect(() => prepareReward({ gold: 0, xpPerCharacter: 0 }, participants)).toThrow();
  });
});

describe('experienceGrantsSchema', () => {
  it('accepts a strict JSON document at both INTEGER boundaries', () => {
    for (const xp of [0, 2 ** 31 - 1]) {
      const value = { schemaVersion: 1, entries: [{ ...entry, xp }] };
      expect(experienceGrantsSchema.safeParse(value)).toMatchObject({ success: true, data: value });
    }
  });
  it.each(
    [
      null,
      JSON.stringify(document),
      [],
      {},
      { ...document, schemaVersion: 2 },
      { ...document, extra: true },
      { ...document, entries: [] },
      { ...document, entries: [entry, { ...entry, characterId: entry.characterId.toUpperCase() }] },
      ...[
        { characterId: 'p1' },
        { xp: '100' },
        { xp: -1 },
        { xp: 1.5 },
        { xp: 2 ** 31 },
        { level: 1 },
        { characterName: ' ' },
        { characterName: 'a'.repeat(51) },
      ].map((change) => ({ ...document, entries: [{ ...entry, ...change }] })),
    ].map((value) => ({ value })),
  )('rejects invalid grant document $value', ({ value }) => {
    expect(experienceGrantsSchema.safeParse(value).success).toBe(false);
  });
});
