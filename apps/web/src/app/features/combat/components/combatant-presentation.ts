import { classPresentation } from '../../../shared/class-presentation';
import type { CombatantResponse } from '../models/combat.model';
import { resourceName } from '../playback/combat-event-presenter';

export function identity({ source }: CombatantResponse) {
  if (source.type === 'ENEMY') {
    return {
      portrait: source.enemyId === 'goblin' ? 'combat/goblin.svg' : 'mark.svg',
      label: 'Enemigo',
      tone: 'enemy',
    };
  }
  const { emblem, label } = classPresentation(source.classId);
  return {
    portrait: emblem === 'unknown' ? 'mark.svg' : 'party/' + emblem + '.svg',
    label,
    tone: emblem,
  };
}

export function resourcesOf(actor: CombatantResponse) {
  return Object.entries(actor.resources).map(([id, value]) => ({
    id,
    label: resourceName(id),
    ...value,
  }));
}
