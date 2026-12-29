import type { CharacterResponseDto } from './character-response.dto.js';

export interface PartyResponseDto {
  id: string;
  name: string;
  gold: number;
  characters: CharacterResponseDto[];
}
