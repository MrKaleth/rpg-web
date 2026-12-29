import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { getClassResources, type Attribute, type CombatantInput } from '@rpg/engine';
import type { Character } from '../../generated/prisma/client.js';
import { definition, type CombatContent } from '../content/content.service.js';
import type { CombatProfile } from '../content/training.js';

export type CharacterInput = Pick<
  Character,
  'id' | 'name' | 'classId' | 'partySlot' | 'level' | 'maxHp' | Attribute
>;

function loadProfile(profile: CombatProfile, limits = profile.resourceLimits) {
  return {
    armorClass: profile.armorClass,
    abilities: [...profile.abilities],
    savingThrowProficiencies: [...profile.savingThrowProficiencies],
    resources: Object.fromEntries(
      Object.entries(limits).map(([id, max]) => [id, { current: max, max }]),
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
    if (!active.length) throw new UnprocessableEntityException({ code: 'PARTY_NOT_READY' });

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
        ...loadProfile(definition(content.classes, classId), getClassResources(classId, level)),
      };
    });

    return [...players, ...this.enemies(content)];
  }
  enemies(content: CombatContent): CombatantInput[] {
    return content.encounter.enemyIds.map((enemyId, index): CombatantInput => {
      const enemy = definition(content.enemies, enemyId);
      return {
        id: `e${index + 1}`,
        source: { type: 'ENEMY', enemyId },
        side: 'ENEMY',
        name:
          content.encounter.enemyIds.filter((id) => id === enemyId).length > 1
            ? `${enemy.name} ${index + 1}`
            : enemy.name,
        level: enemy.level,
        maxHp: enemy.maxHp,
        currentHp: enemy.maxHp,
        attributes: { ...enemy.attributes },
        ...loadProfile(enemy),
      };
    });
  }
}
