import { classPresentation } from '../../../shared/class-presentation';
import type { CombatantResponse } from '../models/combat.model';

export function identity({ source }: CombatantResponse) {
  if (source.type === 'ENEMY') {
    if (source.enemyId === 'goblin-chief') {
      return { portrait: 'combat/goblin-chief.svg', label: 'Jefe enemigo', tone: 'enemy' };
    }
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
