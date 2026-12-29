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
