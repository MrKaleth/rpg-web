import { ConflictException, Injectable } from '@nestjs/common';
import type { Attribute, CombatantInput } from '@rpg/engine';
import type { Character } from '../../generated/prisma/client.js';
import { definition, type CombatContent } from '../content/content.service.js';
import type { CombatProfile } from '../content/training.js';

export type CharacterInput = Pick<
  Character,
  'id' | 'name' | 'classId' | 'partySlot' | 'level' | 'maxHp' | Attribute
>;

function loadProfile(profile: CombatProfile) {
  return {
    armorClass: profile.armorClass,
    abilities: [...profile.abilities],
    savingThrowProficiencies: [...profile.savingThrowProficiencies],
    resources: Object.fromEntries(
      Object.entries(profile.resourceLimits).map(([id, max]) => [id, { current: max, max }]),
    ),
  };
}

@Injectable()
export class CombatantFactory {
  build(characters: readonly CharacterInput[], content: CombatContent): CombatantInput[] {
    const active = characters
      .filter(
        (character): character is CharacterInput & { partySlot: number } =>
          character.partySlot !== null,
      )
      .sort((a, b) => a.partySlot - b.partySlot);
    if (!active.length) throw new ConflictException({ code: 'PARTY_NOT_READY' });

    const players = active.map((character, index): CombatantInput => {
      const {
        id,
        name,
        classId,
        level,
        maxHp,
        strength,
        dexterity,
        constitution,
        intelligence,
        wisdom,
        charisma,
      } = character;
      return {
        id: `p${index + 1}`,
        source: { type: 'CHARACTER', characterId: id, classId },
        side: 'PLAYER',
        name,
        level,
        maxHp,
        currentHp: maxHp,
        attributes: { strength, dexterity, constitution, intelligence, wisdom, charisma },
        ...loadProfile(definition(content.classes, classId)),
      };
    });

    const enemies = content.encounter.enemyIds.map((enemyId, index): CombatantInput => {
      const enemy = definition(content.enemies, enemyId);
      return {
        id: `e${index + 1}`,
        source: { type: 'ENEMY', enemyId },
        side: 'ENEMY',
        name: `${enemy.name} ${index + 1}`,
        level: enemy.level,
        maxHp: enemy.maxHp,
        currentHp: enemy.maxHp,
        attributes: { ...enemy.attributes },
        ...loadProfile(enemy),
      };
    });

    return [...players, ...enemies];
  }
}
