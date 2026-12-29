import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import type {
  CombatDisplayState,
  CombatLogEntry,
  CombatResponse,
  PlaybackCue,
  PlaybackSpeed,
} from '../models/combat.model';
import { project, snapshot } from './combat-display';
import { presentEvents, type VisualStep } from './combat-event-presenter';

interface Sequence {
  response: CombatResponse;
  steps: VisualStep[];
  cursor: number;
  done: () => void;
}

@Injectable()
export class CombatPlaybackService {
  private readonly display = signal<CombatDisplayState | null>(null);
  private readonly entries = signal<CombatLogEntry[]>([]);
  private readonly rate = signal<PlaybackSpeed>(1);
  private readonly currentCue = signal<PlaybackCue | null>(null);
  private readonly currentMessage = signal('');
  private readonly abilities = new Map<string, string>();
  private combatId: string | null = null;
  private generation = 0;
  private sequence?: Sequence;
  private timer?: ReturnType<typeof setTimeout>;
  private nextId = 0;

  readonly displayState = this.display.asReadonly();
  readonly log = this.entries.asReadonly();
  readonly speed = this.rate.asReadonly();
  readonly cue = this.currentCue.asReadonly();
  readonly message = this.currentMessage.asReadonly();

  constructor() {
    inject(DestroyRef).onDestroy(() => this.reset());
  }

  sync(response: CombatResponse): void {
    this.prepare(response);
    this.display.set(snapshot(response));
    for (const action of response.availableActions) {
      if (action.type === 'USE_ABILITY') this.abilities.set(action.abilityId, action.ability.name);
    }
  }

  play(response: CombatResponse, done: () => void): void {
    this.prepare(response);
    // Al crear no hay HP ni recursos previos fiables. Solo se proyectan valores explícitos.
    const before = this.display() ?? { ...snapshot(response), activeCombatantId: null };
    this.display.set(before);
    const steps = presentEvents(response.events, before, this.abilities);
    this.sequence = { response, steps, cursor: 0, done };
    if (this.speed() === 'instant') this.skip();
    else this.advance(this.generation);
  }

  setSpeed(speed: PlaybackSpeed): void {
    this.rate.set(speed);
    if (speed === 'instant') this.skip();
  }

  skip(): void {
    this.finish(this.generation);
  }

  cancel(): void {
    this.generation++;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.sequence = undefined;
    this.currentCue.set(null);
    this.currentMessage.set('');
  }

  reset(): void {
    this.cancel();
    this.combatId = null;
    this.abilities.clear();
    this.entries.set([]);
    this.display.set(null);
  }

  addNotice(message: string): void {
    this.append([{ kind: 'info', message }]);
  }

  private prepare(response: CombatResponse): void {
    if (this.combatId === response.combatId) this.cancel();
    else this.reset();
    this.combatId = response.combatId;
  }

  private advance(generation: number): void {
    const sequence = this.sequence;
    if (!sequence || this.generation !== generation) return;
    while (sequence.cursor < sequence.steps.length) {
      const step = sequence.steps[sequence.cursor++];
      this.display.update((state) => state && step.events.reduce(project, state));
      this.currentCue.set(step.cue);
      this.currentMessage.set(step.message);
      this.append(step.entries);

      const speed = this.speed();
      if (step.duration && speed !== 'instant') {
        this.timer = setTimeout(() => this.advance(generation), step.duration / speed);
        return;
      }
    }
    this.finish(generation);
  }

  private finish(generation: number): void {
    const sequence = this.sequence;
    if (!sequence || this.generation !== generation) return;
    // sync invalida la generación, cancela el reloj y descarta las señales transitorias.
    this.sync(sequence.response);
    this.append(sequence.steps.slice(sequence.cursor).flatMap((step) => step.entries));
    sequence.done();
  }

  private append(entries: Omit<CombatLogEntry, 'id'>[]): void {
    if (entries.length === 0) return;
    const batch = entries.map((entry) => ({ ...entry, id: this.nextId++ }));
    this.entries.update((log) => [...log, ...batch]);
  }
}
