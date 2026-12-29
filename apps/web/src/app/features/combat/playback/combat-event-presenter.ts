import type {
  CombatDisplayState,
  CombatEvent,
  CombatLogEntry,
  PlaybackCue,
} from '../models/combat.model';
import { resourceName } from '../resource-presentation';

type LogLine = Omit<CombatLogEntry, 'id'>;
type Segment = NonNullable<LogLine['segments']>[number];

export interface VisualStep {
  events: CombatEvent[];
  entries: LogLine[];
  message: string;
  cue: PlaybackCue | null;
  duration: number;
}

// Los pasos sin pausa se aplican en el mismo ciclo. El resultado llega con la sincronización final.
const durations: Record<CombatEvent['type'], number> = {
  INITIATIVE_ROLLED: 400,
  ROUND_STARTED: 300,
  TURN_STARTED: 250,
  ABILITY_USED: 350,
  RESOURCE_SPENT: 0,
  ATTACK_ROLLED: 250,
  SAVING_THROW_ROLLED: 250,
  DAMAGE_DEALT: 450,
  HEALING_APPLIED: 450,
  EFFECT_APPLIED: 300,
  EFFECT_EXPIRED: 200,
  COMBATANT_DEFEATED: 400,
  TURN_ENDED: 0,
  COMBAT_ENDED: 0,
};

const attributes = {
  strength: 'Fuerza',
  dexterity: 'Destreza',
  constitution: 'Constitución',
  intelligence: 'Inteligencia',
  wisdom: 'Sabiduría',
  charisma: 'Carisma',
};

const damageTypes = {
  SLASHING: 'cortante',
  PIERCING: 'perforante',
  BLUDGEONING: 'contundente',
  FIRE: 'de fuego',
  ARCANE: 'arcano',
};

const stats = {
  ARMOR_CLASS: 'CA',
  ATTACK_BONUS: 'al ataque',
  SAVING_THROW_BONUS: 'a las salvaciones',
};

export function effectName(abilityId: string): string {
  return abilityId === 'protect' ? 'Protección' : 'Efecto';
}

// La barra de reproducción y el registro comparten una única narración.
function narrative(...parts: (Segment | string)[]) {
  const segments = parts.map((part) => (typeof part === 'string' ? { text: part } : part));
  return { segments, message: segments.map((part) => part.text).join('') };
}

function signed(value: number): string {
  return value < 0 ? `− ${Math.abs(value)}` : `+ ${value}`;
}

function d20({ roll, modifier, total }: { roll: number; modifier: number; total: number }): string {
  return `d20 (${roll}) ${signed(modifier)} = ${total}`;
}

function present(
  event: CombatEvent,
  name: (id: string) => string,
  abilities: ReadonlyMap<string, string>,
  effects: ReadonlyMap<string, string>,
): { entry: LogLine; cue?: PlaybackCue } {
  const actor: Segment = { text: 'actorId' in event ? name(event.actorId) : '', emphasis: 'name' };
  const target: Segment = {
    text: 'targetId' in event ? name(event.targetId) : '',
    emphasis: 'name',
  };
  switch (event.type) {
    case 'INITIATIVE_ROLLED':
      return {
        entry: {
          kind: 'initiative',
          ...narrative(actor, ` obtiene ${event.total} de iniciativa`),
          detail: d20(event),
        },
        cue: { kind: 'initiative', targetIds: [] },
      };
    case 'ROUND_STARTED':
      return { entry: { kind: 'round', message: `Comienza la ronda ${event.round}` } };
    case 'TURN_STARTED':
      return { entry: { kind: 'turn', message: `Turno de ${actor.text}` } };
    case 'ABILITY_USED': {
      // Los enemigos no ofrecen acciones al jugador. Sus eventos solo indican la clave.
      const ability =
        abilities.get(event.abilityId) ??
        (event.abilityId === 'bite' ? 'Mordisco' : 'una habilidad');
      const targets: Segment = { text: event.targetIds.map(name).join(', '), emphasis: 'name' };
      const suffix = targets.text ? [' sobre ', targets] : [];
      return {
        entry: {
          kind: 'action',
          ...narrative(actor, ' utiliza ', { text: ability, emphasis: 'ability' }, ...suffix),
        },
        cue: { kind: 'attack', actorId: event.actorId, targetIds: [...event.targetIds] },
      };
    }
    case 'RESOURCE_SPENT': {
      const resource = resourceName(event.resourceId, event.amount).toLowerCase();
      return {
        entry: {
          kind: 'info',
          ...narrative(actor, ` consume ${event.amount} ${resource}`),
          detail: `Cantidad restante · ${event.remaining}`,
        },
      };
    }
    case 'ATTACK_ROLLED': {
      const result = event.critical ? 'logra un impacto crítico' : event.hit ? 'acierta' : 'falla';
      return {
        entry: {
          kind: event.critical ? 'critical' : event.hit ? 'hit' : 'miss',
          ...narrative(actor, ' ', { text: result, emphasis: 'outcome' }, ' contra ', target),
          detail: `${d20(event)} contra CA ${event.armorClass}`,
        },
        cue: {
          kind: event.critical ? 'critical' : event.hit ? 'attack' : 'miss',
          targetIds: [event.targetId],
          label: event.critical ? '¡Crítico!' : event.hit ? 'Impacto' : 'Fallo',
        },
      };
    }
    case 'SAVING_THROW_ROLLED':
      return {
        entry: {
          kind: 'save',
          ...narrative(
            target,
            ' ',
            { text: event.success ? 'supera' : 'falla', emphasis: 'outcome' },
            ` la salvación de ${attributes[event.attribute]}`,
          ),
          detail: `${d20(event)} contra CD ${event.dc}`,
        },
        cue: {
          kind: 'save',
          targetIds: [event.targetId],
          label: event.success ? 'Salva' : 'Falla',
        },
      };
    case 'DAMAGE_DEALT':
    case 'HEALING_APPLIED': {
      const damage = event.type === 'DAMAGE_DEALT';
      // El importe efectivo puede estar limitado por los HP. No equivale necesariamente a la tirada.
      const dice = event.rolls.length
        ? `Dados (${event.rolls.join(' + ')}) ${signed(event.modifier)} · `
        : '';
      const change = damage
        ? `Daño ${damageTypes[event.damageType]}${event.halved ? ' a la mitad' : ''}`
        : 'Curación';
      return {
        entry: {
          kind: damage ? 'damage' : 'heal',
          ...narrative(target, damage ? ' recibe ' : ' recupera ', {
            text: damage ? `${event.amount} de daño` : `${event.amount} HP`,
            emphasis: 'amount',
          }),
          detail: `${dice}${change} · ${event.remainingHp} HP restantes`,
        },
        cue: {
          kind: damage ? 'damage' : 'heal',
          targetIds: [event.targetId],
          label: `${damage ? '−' : '+'}${event.amount}`,
        },
      };
    }
    case 'EFFECT_APPLIED': {
      const label = effectName(event.abilityId);
      const { value, stat, remainingTurns } = event.effect;
      return {
        entry: {
          kind: 'effect',
          ...narrative(target, ' recibe ', { text: label, emphasis: 'ability' }),
          detail: `${signed(value)} ${stats[stat]} · ${remainingTurns} turno${remainingTurns === 1 ? '' : 's'}`,
        },
        cue: { kind: 'effect', targetIds: [event.targetId], label },
      };
    }
    case 'EFFECT_EXPIRED':
      return {
        entry: {
          kind: 'expired',
          ...narrative(
            'Expira ',
            { text: effects.get(event.effectId) ?? 'un efecto', emphasis: 'ability' },
            ' sobre ',
            target,
          ),
        },
        cue: { kind: 'effect', targetIds: [event.targetId], label: 'Expira' },
      };
    case 'COMBATANT_DEFEATED':
      return {
        entry: { kind: 'defeat', ...narrative(target, ' queda fuera de combate') },
        cue: { kind: 'defeat', targetIds: [event.targetId], label: 'Fuera' },
      };
    case 'TURN_ENDED':
      return { entry: { kind: 'turn-end', message: `Fin del turno de ${actor.text}` } };
    case 'COMBAT_ENDED':
      return {
        entry: { kind: 'result', message: event.outcome === 'VICTORY' ? 'Victoria' : 'Derrota' },
      };
  }
}

export function presentEvents(
  events: CombatEvent[],
  before: CombatDisplayState,
  abilities: ReadonlyMap<string, string>,
): VisualStep[] {
  const steps: VisualStep[] = [];
  const name = (id: string) => before.combatants[id]?.name ?? 'Combatiente';
  const effects = new Map<string, string>();
  for (const combatant of Object.values(before.combatants)) {
    for (const effect of combatant.effects) effects.set(effect.id, effectName(effect.abilityId));
  }

  for (const event of events) {
    if (event.type === 'EFFECT_APPLIED') effects.set(event.effect.id, effectName(event.abilityId));
    const { entry, cue } = present(event, name, abilities, effects);
    const previous = steps.at(-1);
    const initiative = event.type === 'INITIATIVE_ROLLED';
    if (
      previous &&
      ((initiative && previous.cue?.kind === 'initiative') ||
        (event.type === 'RESOURCE_SPENT' && previous.events[0].type === 'ABILITY_USED'))
    ) {
      previous.entries.push(entry);
      previous.events.push(event);
    } else {
      steps.push({
        events: [event],
        entries: [entry],
        message: initiative ? 'Se determina la iniciativa' : entry.message,
        cue: cue ?? null,
        duration: durations[event.type],
      });
    }
  }
  return steps;
}
