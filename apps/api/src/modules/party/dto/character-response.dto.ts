export interface CharacterResponseDto {
  id: string;
  name: string;
  classId: string;
  companionId: string | null;
  isProtagonist: boolean;
  partySlot: number | null;
  level: number;
  experience: number;
  maxHp: number;
  attributes: {
    strength: number;
    dexterity: number;
    constitution: number;
    intelligence: number;
    wisdom: number;
    charisma: number;
  };
}
