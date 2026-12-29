import type { PartyResponseDto } from './dto/party-response.dto.js';
import type { PartyRecord } from './party.query.js';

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
