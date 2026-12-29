import { describe, expect, it } from 'vitest';
import {
  calculateLevelUp,
  getClassResources,
  getLevelProgress,
  ProgressionError,
} from '../src/index.js';
import { deepFreeze } from './helpers/combat.js';

const fighter = deepFreeze({
  classId: 'fighter',
  level: 1,
  experience: 300,
  maxHp: 12,
  constitution: 14,
});

function rejects(operation: () => unknown, code: ProgressionError['code']) {
  try {
    operation();
  } catch (error) {
    expect(error).toBeInstanceOf(ProgressionError);
    expect(error).toMatchObject({ code });
    return;
  }
  expect.fail(`Expected progression error ${code}`);
}

describe('getLevelProgress', () => {
  it.each([
    [0, 300],
    [1, 299],
    [100, 200],
    [200, 100],
    [299, 1],
  ])('reports %i cumulative XP with %i left to earn', (experience, remaining) => {
    const progress = getLevelProgress(experience);
    expect(progress).toStrictEqual({
      targetLevel: 1,
      levelCap: 2,
      isAtLevelCap: false,
      currentLevelExperience: 0,
      nextLevelExperience: 300,
      experienceToNextLevel: remaining,
    });
    expect(getLevelProgress(experience, 1)).toStrictEqual(progress);
    expect(Object.isFrozen(progress)).toBe(true);
  });

  it.each([300, 301, 400, 900, 1500, 2_147_483_647])(
    'has no further threshold at %i XP',
    (experience) => {
      const progress = getLevelProgress(experience);
      expect(progress).toStrictEqual({
        targetLevel: 2,
        levelCap: 2,
        isAtLevelCap: true,
        currentLevelExperience: 300,
        nextLevelExperience: null,
        experienceToNextLevel: null,
      });
      expect(getLevelProgress(experience, 2)).toStrictEqual(progress);
      expect(Object.isFrozen(progress)).toBe(true);
    },
  );

  it.each([300, 400, 1500])('distinguishes a pending level at %i XP from an applied one', (xp) => {
    expect(getLevelProgress(xp, 1)).toStrictEqual({
      targetLevel: 2,
      levelCap: 2,
      isAtLevelCap: false,
      currentLevelExperience: 0,
      nextLevelExperience: 300,
      experienceToNextLevel: 0,
    });
  });
});

describe('calculateLevelUp', () => {
  it.each([
    { name: 'Dario', classId: 'fighter', maxHp: 12, gain: 8, total: 20 },
    { name: 'Lyra', classId: 'cleric', maxHp: 10, gain: 7, total: 17 },
    { name: 'Aldren', classId: 'wizard', maxHp: 8, gain: 6, total: 14 },
  ])(
    'applies the level 2 gain once to $name at exactly 300 XP',
    ({ classId, maxHp, gain, total }) => {
      const input = deepFreeze({ ...fighter, classId, maxHp });
      const before = structuredClone(input);
      const result = calculateLevelUp(input);
      expect(result).toStrictEqual({
        previousLevel: 1,
        level: 2,
        deltaMaxHp: gain,
        maxHp: total,
        changed: true,
      });
      expect(Object.isFrozen(result)).toBe(true);
      expect(calculateLevelUp(structuredClone(input))).toStrictEqual(result);
      expect(input).toStrictEqual(before);

      const applied = deepFreeze({ ...input, level: result.level, maxHp: result.maxHp });
      const unchanged = {
        previousLevel: 2,
        level: 2,
        deltaMaxHp: 0,
        maxHp: total,
        changed: false,
      };
      expect(calculateLevelUp(applied)).toStrictEqual(unchanged);
      expect(calculateLevelUp({ ...applied, experience: 400 })).toStrictEqual(unchanged);
    },
  );

  it.each([0, 250, 299])('keeps level 1 and the existing maximum at %i XP', (experience) => {
    expect(calculateLevelUp({ ...fighter, experience, maxHp: 23 })).toStrictEqual({
      previousLevel: 1,
      level: 1,
      deltaMaxHp: 0,
      maxHp: 23,
      changed: false,
    });
  });

  it('applies a single gain on a jump from 250 to 350 XP', () => {
    const character = deepFreeze({ ...fighter, experience: 250 });
    const awarded = { ...character, experience: character.experience + 100 };
    expect(calculateLevelUp(awarded)).toStrictEqual({
      previousLevel: 1,
      level: 2,
      deltaMaxHp: 8,
      maxHp: 20,
      changed: true,
    });
    expect(awarded.experience).toBe(350);
    expect(character.experience).toBe(250);
  });

  it.each([400, 900, 1500, 2_147_483_647])(
    'applies pending progression at %i XP and preserves an already applied maximum',
    (experience) => {
      const input = { ...fighter, experience, maxHp: 17 };
      expect(calculateLevelUp(input)).toStrictEqual({
        previousLevel: 1,
        level: 2,
        deltaMaxHp: 8,
        maxHp: 25,
        changed: true,
      });
      expect(calculateLevelUp({ ...input, level: 2 })).toStrictEqual({
        previousLevel: 2,
        level: 2,
        deltaMaxHp: 0,
        maxHp: 17,
        changed: false,
      });
    },
  );

  it.each([
    { classId: 'fighter', constitution: 17, gain: 9 },
    { classId: 'cleric', constitution: 10, gain: 5 },
    { classId: 'wizard', constitution: 11, gain: 4 },
    { classId: 'fighter', constitution: 9, gain: 5 },
    { classId: 'cleric', constitution: 7, gain: 3 },
    { classId: 'wizard', constitution: 1, gain: 1 },
    { classId: 'cleric', constitution: 1, gain: 1 },
    { classId: 'wizard', constitution: 32_767, gain: 16_382 },
  ])(
    'adds $gain HP to a $classId with Constitution $constitution',
    ({ classId, constitution, gain }) => {
      const result = calculateLevelUp({ ...fighter, classId, constitution, maxHp: 19 });
      expect(result.deltaMaxHp).toBe(gain);
      expect(result.maxHp).toBe(19 + gain);
    },
  );

  it('accepts both HP endpoints and checks overflow only for an effective increase', () => {
    expect(calculateLevelUp({ ...fighter, maxHp: 1 }).maxHp).toBe(9);
    expect(calculateLevelUp({ ...fighter, maxHp: 32_759 }).maxHp).toBe(32_767);
    expect(calculateLevelUp({ ...fighter, maxHp: 32_767, level: 2 }).maxHp).toBe(32_767);
    rejects(() => calculateLevelUp({ ...fighter, maxHp: 32_760 }), 'PROGRESSION_VALUE_OVERFLOW');
  });
});

describe('getClassResources', () => {
  it.each([
    { classId: 'fighter', level: 1, limits: {} },
    { classId: 'fighter', level: 2, limits: {} },
    { classId: 'cleric', level: 1, limits: { spell_slot_1: 2 } },
    { classId: 'cleric', level: 2, limits: { spell_slot_1: 3 } },
    { classId: 'wizard', level: 1, limits: { spell_slot_1: 2 } },
    { classId: 'wizard', level: 2, limits: { spell_slot_1: 3 } },
  ])('returns immutable capacities for a level $level $classId', ({ classId, level, limits }) => {
    const result = getClassResources(classId, level);
    expect(result).toStrictEqual(limits);
    expect(Object.isFrozen(result)).toBe(true);
    expect(getClassResources(classId, level)).toStrictEqual(result);
  });
});

describe('progression invariants', () => {
  it.each([-1, 299.5, NaN, Infinity, -Infinity])('rejects invalid XP %s', (experience) => {
    rejects(() => getLevelProgress(experience), 'PROGRESSION_STATE_INCONSISTENT');
    rejects(() => calculateLevelUp({ ...fighter, experience }), 'PROGRESSION_STATE_INCONSISTENT');
  });

  it('rejects XP beyond the cumulative limit', () => {
    const experience = 2_147_483_648;
    rejects(() => getLevelProgress(experience), 'PROGRESSION_VALUE_OVERFLOW');
    rejects(() => calculateLevelUp({ ...fighter, experience }), 'PROGRESSION_VALUE_OVERFLOW');
  });

  it.each([0, 299])('rejects level 2 with only %i XP without reducing it', (experience) => {
    rejects(() => getLevelProgress(experience, 2), 'PROGRESSION_STATE_INCONSISTENT');
    rejects(
      () => calculateLevelUp({ ...fighter, level: 2, experience }),
      'PROGRESSION_STATE_INCONSISTENT',
    );
  });

  it.each([-1, 0, 1.5, 2.5, NaN, Infinity, -Infinity])('rejects invalid level %s', (level) => {
    rejects(() => getLevelProgress(300, level), 'PROGRESSION_STATE_INCONSISTENT');
    rejects(() => calculateLevelUp({ ...fighter, level }), 'PROGRESSION_STATE_INCONSISTENT');
    rejects(() => getClassResources('cleric', level), 'PROGRESSION_STATE_INCONSISTENT');
  });

  it.each([3, 20, 21])('distinguishes unsupported level %i from inconsistent data', (level) => {
    rejects(() => getLevelProgress(900, level), 'UNSUPPORTED_PROGRESSION_LEVEL');
    rejects(
      () => calculateLevelUp({ ...fighter, level, experience: 900 }),
      'UNSUPPORTED_PROGRESSION_LEVEL',
    );
    rejects(() => getClassResources('cleric', level), 'UNSUPPORTED_PROGRESSION_LEVEL');
  });

  it.each([-1, 0, 1.5, NaN, Infinity, -Infinity])(
    'rejects invalid HP or Constitution %s',
    (value) => {
      rejects(
        () => calculateLevelUp({ ...fighter, maxHp: value }),
        'PROGRESSION_STATE_INCONSISTENT',
      );
      rejects(
        () => calculateLevelUp({ ...fighter, constitution: value }),
        'PROGRESSION_STATE_INCONSISTENT',
      );
    },
  );

  it('checks out-of-range HP and Constitution even without a level change', () => {
    const input = { ...fighter, experience: 0 };
    rejects(() => calculateLevelUp({ ...input, maxHp: 32_768 }), 'PROGRESSION_VALUE_OVERFLOW');
    rejects(
      () => calculateLevelUp({ ...input, constitution: 32_768 }),
      'PROGRESSION_VALUE_OVERFLOW',
    );
  });

  it.each(['', 'ranger', 'FIGHTER', 'constructor', '__proto__'])(
    'rejects unsupported class "%s" even without a level change',
    (classId) => {
      rejects(() => getClassResources(classId, 1), 'UNSUPPORTED_PROGRESSION_CLASS');
      rejects(
        () => calculateLevelUp({ ...fighter, classId, experience: 0 }),
        'UNSUPPORTED_PROGRESSION_CLASS',
      );
      rejects(() => calculateLevelUp({ ...fighter, classId }), 'UNSUPPORTED_PROGRESSION_CLASS');
    },
  );
});
