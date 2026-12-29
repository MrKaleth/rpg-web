import type { CombatantResponse } from './models/combat.model';

function spellLevel(resourceId: string): string | undefined {
  return /^spell_slot_([1-9]\d*)$/.exec(resourceId)?.[1];
}

export function resourceName(resourceId: string, quantity = 1): string {
  const level = spellLevel(resourceId);
  const noun = level ? 'Espacio' : 'Recurso';
  return noun + (quantity === 1 ? '' : 's') + (level ? ' de nivel ' + level : '');
}

export function resourcesOf(actor: Pick<CombatantResponse, 'resources'>) {
  return Object.entries(actor.resources).map(([id, { current, max }]) => {
    const level = spellLevel(id);
    const available = resourceName(id, current).toLowerCase();
    return {
      id,
      current,
      max,
      label: resourceName(id, max),
      shortLabel: level ? 'Nv. ' + level : resourceName(id, max),
      description: `${current} ${available} disponible${current === 1 ? '' : 's'} de ${max}`,
      // Las capacidades grandes se expresan solo en cifras.
      gems: max <= 5 ? Array.from({ length: max }, (_, index) => index < current) : [],
    };
  });
}
