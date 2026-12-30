import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, type Observable } from 'rxjs';
import { once } from '../../../shared/http/once';
import type { Character, Party } from '../models/party.model';

function amount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function positive(value: unknown): boolean {
  return amount(value) && value > 0;
}

function text(value: unknown): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function validProgression({ level, experience, progression }: Character): boolean {
  if (!progression || !positive(level)) return false;
  const {
    levelCap,
    isAtLevelCap,
    currentLevelExperience,
    nextLevelExperience,
    experienceToNextLevel,
  } = progression;
  if (
    !positive(levelCap) ||
    level > levelCap ||
    isAtLevelCap !== (level === levelCap) ||
    !amount(currentLevelExperience) ||
    currentLevelExperience > experience
  )
    return false;
  if (isAtLevelCap) return nextLevelExperience === null && experienceToNextLevel === null;

  // La XP histórica puede haber alcanzado el umbral antes de aplicarse la mejora.
  return (
    amount(nextLevelExperience) &&
    nextLevelExperience > currentLevelExperience &&
    experienceToNextLevel === Math.max(0, nextLevelExperience - experience)
  );
}

export function validCharacter(character: Character): boolean {
  const {
    id,
    name,
    classId,
    companionId,
    isProtagonist,
    partySlot,
    maxHp,
    attributes,
    resourceLimits,
  } = character;
  return (
    text(id) &&
    text(name) &&
    text(classId) &&
    (companionId === null || text(companionId)) &&
    typeof isProtagonist === 'boolean' &&
    (partySlot === null || amount(partySlot)) &&
    amount(character.experience) &&
    positive(maxHp) &&
    !!attributes &&
    [
      attributes.strength,
      attributes.dexterity,
      attributes.constitution,
      attributes.intelligence,
      attributes.wisdom,
      attributes.charisma,
    ].every(positive) &&
    !!resourceLimits &&
    typeof resourceLimits === 'object' &&
    !Array.isArray(resourceLimits) &&
    Object.entries(resourceLimits).every(([id, limit]) => text(id) && amount(limit)) &&
    validProgression(character)
  );
}

function requireParty(party: Party | null): Party {
  if (
    !party ||
    !amount(party.gold) ||
    !Array.isArray(party.characters) ||
    !party.characters.every((character) => character && amount(character.experience))
  ) {
    throw new Error('Invalid party balances');
  }
  if (
    !text(party.id) ||
    !text(party.name) ||
    !party.characters.every(validCharacter) ||
    new Set(party.characters.map((character) => character.id)).size !== party.characters.length
  )
    throw new Error('Invalid party response');
  return party;
}

@Injectable({ providedIn: 'root' })
export class PartyApiService {
  private readonly http = inject(HttpClient);

  getParty(): Observable<Party> {
    return once(
      this.http.get<Party | null>('/api/party', { cache: 'no-store' }).pipe(map(requireParty)),
    );
  }
}
