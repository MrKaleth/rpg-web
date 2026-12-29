import { attributeModifier } from '../rules/attributes.js';
import type { ResourceId } from '../schemas/ability.js';

type ProgressionErrorCode =
  | 'PROGRESSION_STATE_INCONSISTENT'
  | 'UNSUPPORTED_PROGRESSION_CLASS'
  | 'UNSUPPORTED_PROGRESSION_LEVEL'
  | 'PROGRESSION_VALUE_OVERFLOW';

export class ProgressionError extends Error {
  constructor(readonly code: ProgressionErrorCode) {
    super(code);
  }
}

const thresholds = Object.freeze({ 1: 0, 2: 300 } as const);
type Level = keyof typeof thresholds;
export const levelCap = 2 satisfies Level;
const slots = Object.freeze({ 1: 2, 2: 3 } satisfies Record<Level, number>);
const classes = Object.freeze({
  fighter: Object.freeze({ fixedHp: 6, spellcaster: false }),
  cleric: Object.freeze({ fixedHp: 5, spellcaster: true }),
  wizard: Object.freeze({ fixedHp: 4, spellcaster: true }),
});

function classRules(classId: string) {
  switch (classId) {
    case 'fighter':
    case 'cleric':
    case 'wizard':
      return classes[classId];
    default:
      throw new ProgressionError('UNSUPPORTED_PROGRESSION_CLASS');
  }
}

function checkInteger(value: number, min: number, max: number) {
  if (!Number.isInteger(value) || value < min)
    throw new ProgressionError('PROGRESSION_STATE_INCONSISTENT');
  if (value > max) throw new ProgressionError('PROGRESSION_VALUE_OVERFLOW');
}

function checkLevel(level: number): asserts level is Level {
  if (!Number.isInteger(level) || level < 1)
    throw new ProgressionError('PROGRESSION_STATE_INCONSISTENT');
  if (level > levelCap) throw new ProgressionError('UNSUPPORTED_PROGRESSION_LEVEL');
}

export function getLevelProgress(experience: number, appliedLevel?: number) {
  checkInteger(experience, 0, 2_147_483_647);
  const targetLevel = experience >= thresholds[2] ? 2 : 1;
  const level = appliedLevel ?? targetLevel;
  checkLevel(level);
  if (level > targetLevel) throw new ProgressionError('PROGRESSION_STATE_INCONSISTENT');

  // Una ficha heredada puede haber ganado la XP sin haber aplicado aún la mejora.
  const nextLevelExperience = level === levelCap ? null : thresholds[2];
  return Object.freeze({
    targetLevel,
    levelCap,
    isAtLevelCap: level === levelCap,
    currentLevelExperience: thresholds[level],
    nextLevelExperience,
    experienceToNextLevel:
      nextLevelExperience === null ? null : Math.max(0, nextLevelExperience - experience),
  });
}

export interface ProgressionInput {
  readonly classId: string;
  readonly level: number;
  readonly experience: number;
  readonly maxHp: number;
  readonly constitution: number;
}

export function calculateLevelUp(input: ProgressionInput) {
  const { level: previousLevel, experience, constitution } = input;
  const rules = classRules(input.classId);
  checkInteger(input.maxHp, 1, 32_767);
  checkInteger(constitution, 1, 32_767);
  checkLevel(previousLevel);
  const { targetLevel: level } = getLevelProgress(experience, previousLevel);
  const changed = level > previousLevel;
  const deltaMaxHp = changed ? Math.max(1, rules.fixedHp + attributeModifier(constitution)) : 0;
  const maxHp = input.maxHp + deltaMaxHp;
  checkInteger(maxHp, 1, 32_767);
  return Object.freeze({ previousLevel, level, deltaMaxHp, maxHp, changed });
}

export function getClassResources(
  classId: string,
  level: number,
): Readonly<Record<ResourceId, number>> {
  checkLevel(level);
  return classRules(classId).spellcaster
    ? Object.freeze({ spell_slot_1: slots[level] })
    : Object.freeze({});
}
