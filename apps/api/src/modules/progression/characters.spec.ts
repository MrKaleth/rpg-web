import { expect, it } from 'vitest';
import { planProgression } from './characters.js';

const hero = Object.freeze({
  id: 'hero',
  classId: 'fighter',
  level: 1,
  experience: 200,
  maxHp: 12,
  constitution: 14,
});

it.each([
  [0, 1, 12, 100, 1, 12],
  [100, 1, 12, 200, 1, 12],
  [200, 1, 12, 300, 2, 20],
  [250, 1, 12, 350, 2, 20],
  [400, 1, 12, 500, 2, 20],
  [300, 2, 20, 400, 2, 20],
  [900, 2, 20, 1000, 2, 20],
  [2_147_483_547, 2, 20, 2_147_483_647, 2, 20],
])(
  'plans a single protected update from %i XP and level %i',
  (previous, applied, hp, experience, level, maxHp) => {
    const input = Object.freeze({ ...hero, experience: previous, level: applied, maxHp: hp });
    expect(planProgression(input, 100)).toStrictEqual({
      id: hero.id,
      xp: 100,
      improvement: level === applied ? undefined : { level, maxHp },
      expected: { ...hero, experience, level, maxHp },
    });
  },
);

it.each([-1, 1.5, NaN, Infinity])('refuses invalid XP %s before addition', (xp) => {
  expect(() => planProgression({ ...hero, experience: xp }, 100)).toThrow(
    'PROGRESSION_STATE_INCONSISTENT',
  );
  expect(() => planProgression(hero, xp)).toThrow('PROGRESSION_STATE_INCONSISTENT');
});

it('does not make a premature level consistent by crediting the current reward', () => {
  expect(() => planProgression({ ...hero, level: 2 }, 100)).toThrow(
    'PROGRESSION_STATE_INCONSISTENT',
  );
});

it('distinguishes HP and XP overflow from a valid boundary', () => {
  expect(planProgression({ ...hero, maxHp: 32_759 }, 100).expected.maxHp).toBe(32_767);
  expect(() => planProgression({ ...hero, maxHp: 32_760 }, 100)).toThrow(
    'PROGRESSION_VALUE_OVERFLOW',
  );
  expect(() => planProgression({ ...hero, experience: 2_147_483_548 }, 100)).toThrow(
    'PROGRESSION_VALUE_OVERFLOW',
  );
});

it('uses the same improvement without granting XP when reconciling', () => {
  const pending = { ...hero, experience: 400 };
  const { expected } = planProgression(pending, 0);
  expect(expected).toEqual({ ...pending, level: 2, maxHp: 20 });
  expect(planProgression(expected, 0).improvement).toBeUndefined();
});
