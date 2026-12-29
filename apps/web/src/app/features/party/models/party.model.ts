export interface Party {
  readonly id: string;
  readonly name: string;
  readonly gold: number;
  readonly characters: readonly Character[];
}

export interface Character {
  readonly id: string;
  readonly name: string;
  readonly classId: string;
  readonly companionId: string | null;
  readonly isProtagonist: boolean;
  readonly partySlot: number | null;
  readonly level: number;
  readonly experience: number;
  readonly progression: CharacterProgression;
  readonly resourceLimits: Readonly<Record<string, number>>;
  readonly maxHp: number;
  readonly attributes: CharacterAttributes;
}

export interface CharacterProgression {
  readonly levelCap: number;
  readonly isAtLevelCap: boolean;
  readonly currentLevelExperience: number;
  readonly nextLevelExperience: number | null;
  readonly experienceToNextLevel: number | null;
}

export interface CharacterAttributes {
  readonly strength: number;
  readonly dexterity: number;
  readonly constitution: number;
  readonly intelligence: number;
  readonly wisdom: number;
  readonly charisma: number;
}
