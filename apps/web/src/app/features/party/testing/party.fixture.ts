import type { Character, Party } from '../models/party.model';

export const characterFixture: Character = {
  id: 'hero',
  name: 'Vera',
  classId: 'fighter',
  companionId: null,
  isProtagonist: true,
  partySlot: 0,
  level: 4,
  experience: 1280,
  progression: {
    levelCap: 4,
    isAtLevelCap: true,
    currentLevelExperience: 1000,
    nextLevelExperience: null,
    experienceToNextLevel: null,
  },
  resourceLimits: {},
  maxHp: 35,
  attributes: {
    strength: 17,
    dexterity: 11,
    constitution: 15,
    intelligence: 9,
    wisdom: 13,
    charisma: 8,
  },
};

export const partyFixture: Party = {
  id: 'party',
  name: 'La guardia del alba',
  gold: 73,
  characters: [characterFixture],
};

export function heroFixture(
  level: 1 | 2,
  experience: number,
  classId: 'fighter' | 'cleric' | 'wizard' = 'fighter',
): Character {
  const hp = { fighter: [12, 20], cleric: [10, 17], wizard: [8, 14] };
  return {
    ...characterFixture,
    classId,
    level,
    experience,
    maxHp: hp[classId][level - 1],
    resourceLimits: classId === 'fighter' ? {} : { spell_slot_1: level === 1 ? 2 : 3 },
    progression: {
      levelCap: 2,
      isAtLevelCap: level === 2,
      currentLevelExperience: level === 1 ? 0 : 300,
      nextLevelExperience: level === 1 ? 300 : null,
      experienceToNextLevel: level === 1 ? Math.max(0, 300 - experience) : null,
    },
  };
}
