import { calculateLevelUp, getClassResources, getLevelProgress } from '@rpg/engine';
import type { CharacterResponseDto } from './dto/character-response.dto.js';
import type { PartyResponseDto } from './dto/party-response.dto.js';
import type { PartyRecord } from './party.query.js';

function progression(
  character: PartyRecord['characters'][number],
): CharacterResponseDto['progression'] {
  // Detecta también una mejora pendiente que desbordaría los PG. El GET solo expone el nivel aplicado.
  calculateLevelUp(character);
  const progress = getLevelProgress(character.experience, character.level);
  return {
    levelCap: progress.levelCap,
    isAtLevelCap: progress.isAtLevelCap,
    currentLevelExperience: progress.currentLevelExperience,
    nextLevelExperience: progress.nextLevelExperience,
    experienceToNextLevel: progress.experienceToNextLevel,
  };
}

export class PartyMapper {
  static toResponse(party: PartyRecord): PartyResponseDto {
    return {
      id: party.id,
      name: party.name,
      gold: party.gold,
      characters: party.characters.map((character) => ({
        id: character.id,
        name: character.name,
        classId: character.classId,
        companionId: character.companionId,
        isProtagonist: character.isProtagonist,
        partySlot: character.partySlot,
        level: character.level,
        experience: character.experience,
        progression: progression(character),
        resourceLimits: getClassResources(character.classId, character.level),
        maxHp: character.maxHp,
        attributes: {
          strength: character.strength,
          dexterity: character.dexterity,
          constitution: character.constitution,
          intelligence: character.intelligence,
          wisdom: character.wisdom,
          charisma: character.charisma,
        },
      })),
    };
  }
}
