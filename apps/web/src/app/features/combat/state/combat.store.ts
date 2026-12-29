import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { type Observable, Subject, takeUntil } from 'rxjs';
import { CombatApiService } from '../data-access/combat-api.service';
import type { CombatResponse, UseAbility } from '../models/combat.model';
import { CombatPlaybackService } from '../playback/combat-playback.service';
import { classifyError, failureMessage, rejectedAction, uncertain } from './combat-errors';

type Selection =
  { type: 'USE_ABILITY'; abilityId: string; targetId: string | null } | { type: 'END_TURN' };

interface Lookup {
  id: string | null;
  reason: 'enter' | 'stale' | 'existing' | 'adventure' | 'uncertain' | 'refresh';
}

type CombatUiState =
  | { phase: 'loading' | 'syncing' | 'replaying' }
  | { phase: 'submitting'; creating: boolean }
  | { phase: 'ready'; selection?: Selection; notice?: string; error?: string }
  | { phase: 'idle' | 'finished'; notice?: string }
  | { phase: 'error'; error: string; retry?: Lookup };

const combatIdPattern =
  /^([a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;

function isIndividual({ ability }: UseAbility): boolean {
  return ability.targeting === 'SINGLE_ALLY' || ability.targeting === 'SINGLE_ENEMY';
}

@Injectable()
export class CombatStore {
  private readonly api = inject(CombatApiService);
  private readonly playback = inject(CombatPlaybackService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly routeChanged = new Subject<void>();
  private routeId: string | null | undefined;

  private readonly confirmed = signal<CombatResponse | null>(null);
  private readonly uiState = signal<CombatUiState>({ phase: 'loading' });
  readonly confirmedCombat = this.confirmed.asReadonly();
  readonly phase = computed(() => this.uiState().phase);
  readonly notice = computed(() => {
    const ui = this.uiState();
    return 'notice' in ui ? (ui.notice ?? null) : null;
  });
  readonly error = computed(() => {
    const ui = this.uiState();
    return 'error' in ui ? (ui.error ?? null) : null;
  });
  readonly canRetry = computed(() => {
    const ui = this.uiState();
    return ui.phase === 'error' && !!ui.retry;
  });
  readonly canSync = computed(() => this.phase() === 'ready' && !!this.error());
  readonly isStarting = computed(() => {
    const ui = this.uiState();
    return ui.phase === 'submitting' && ui.creating;
  });
  readonly isFinished = computed(
    () => this.phase() === 'finished' || (this.isStarting() && !!this.confirmed()?.state.outcome),
  );
  readonly canSkipPlayback = computed(() => this.phase() === 'replaying');
  readonly canAct = computed(
    () => this.phase() === 'ready' && this.confirmed()?.state.phase === 'AWAITING_ACTION',
  );
  private readonly options = computed(() =>
    this.canAct() ? (this.confirmed()?.availableActions ?? []) : [],
  );
  private readonly uses = computed(() =>
    this.options().filter((action) => action.type === 'USE_ABILITY'),
  );
  readonly abilities = computed(() => [
    ...new Map(this.uses().map((option) => [option.abilityId, option])).values(),
  ]);
  readonly canEndTurn = computed(() => this.options().some((action) => action.type === 'END_TURN'));
  private readonly selection = computed(() => {
    const ui = this.uiState();
    return ui.phase === 'ready' ? ui.selection : undefined;
  });
  readonly selectedAbility = computed(() => {
    const selection = this.selection();
    return selection?.type === 'USE_ABILITY'
      ? (this.abilities().find((use) => use.abilityId === selection.abilityId) ?? null)
      : null;
  });
  readonly selectedTargetId = computed(() => {
    const selection = this.selection();
    return selection?.type === 'USE_ABILITY' ? selection.targetId : null;
  });
  readonly endTurnPending = computed(() => this.selection()?.type === 'END_TURN');
  private readonly selectedUses = computed(() =>
    this.uses().filter((use) => use.abilityId === this.selectedAbility()?.abilityId),
  );
  readonly selectableTargets = computed(() =>
    this.selectedUses()
      .filter(isIndividual)
      .flatMap((use) => use.targetIds),
  );

  // El alcance del área solo se indica en pantalla. El servidor resuelve sus destinatarios.
  readonly highlightedTargets = computed(() => {
    const state = this.confirmed()?.state;
    const use = this.selectedAbility();
    if (!state?.activeCombatantId || !use || isIndividual(use)) return [];
    if (use.ability.targeting === 'SELF') return [state.activeCombatantId];
    const side = state.combatants[state.activeCombatantId].side;
    const allies = use.ability.targeting === 'ALL_ALLIES';
    return state.initiativeOrder.filter((id) => (state.combatants[id].side === side) === allies);
  });

  private readonly pendingAction = computed(() => {
    if (this.endTurnPending()) return this.options().find((action) => action.type === 'END_TURN');
    return this.selectedUses().find((use) =>
      isIndividual(use)
        ? use.targetIds.length === 1 && use.targetIds[0] === this.selectedTargetId()
        : use.targetIds.length === 0,
    );
  });
  readonly canConfirm = computed(() => !!this.pendingAction());

  enter(id: string | null): void {
    // replaceUrl también emite queryParamMap en la misma instancia de página.
    if (id === this.routeId) return;
    this.routeId = id;
    this.routeChanged.next();
    this.playback.reset();
    this.confirmed.set(null);
    if (id !== null && !combatIdPattern.test(id)) {
      this.uiState.set({
        phase: 'error',
        error: failureMessage({ status: 400, code: 'INVALID_COMBAT_ID' }),
      });
      return;
    }
    this.read({ id, reason: 'enter' });
  }

  retry(): void {
    const ui = this.uiState();
    if (ui.phase === 'error' && ui.retry) this.read(ui.retry);
  }

  sync(): void {
    const combat = this.confirmed();
    if (combat && this.canSync()) this.read({ id: combat.combatId, reason: 'refresh' });
  }

  createCombat(): void {
    if (this.phase() !== 'idle' && this.phase() !== 'finished') return;
    this.write(null, this.api.createCombat());
  }

  selectAbility(abilityId: string): void {
    if (!this.abilities().some((use) => use.abilityId === abilityId)) return;
    this.uiState.set({
      phase: 'ready',
      selection: { type: 'USE_ABILITY', abilityId, targetId: null },
    });
  }

  selectTarget(targetId: string): void {
    const use = this.selectedAbility();
    if (!use || !this.selectableTargets().includes(targetId)) return;
    this.uiState.set({
      phase: 'ready',
      selection: { type: 'USE_ABILITY', abilityId: use.abilityId, targetId },
    });
    if (use.ability.resourceCost === null) this.confirm();
  }

  endTurn(): void {
    if (!this.canEndTurn()) return;
    this.uiState.set({ phase: 'ready', selection: { type: 'END_TURN' } });
    if (!this.abilities().length) this.confirm();
  }

  cancel(): void {
    if (this.selection()) this.uiState.set({ phase: 'ready' });
  }

  confirm(): void {
    const option = this.pendingAction();
    const combat = this.confirmed();
    if (!combat || !option || !this.canAct()) return;
    this.write(
      combat.combatId,
      this.api.executeAction(combat.combatId, {
        expectedVersion: combat.version,
        action: option,
      }),
    );
  }

  private onRoute<T>(request: Observable<T>): Observable<T> {
    return request.pipe(takeUntil(this.routeChanged), takeUntilDestroyed(this.destroyRef));
  }

  private replaceId(id: string | null): void {
    if (id === this.routeId) return;
    this.routeId = id;
    void this.router.navigate(['/combat'], { queryParams: id ? { id } : {}, replaceUrl: true });
  }

  private read(lookup: Lookup): void {
    const { id, reason } = lookup;
    if (reason !== 'enter') this.playback.cancel();
    this.uiState.set({ phase: reason === 'enter' ? 'loading' : 'syncing' });
    this.onRoute(id === null ? this.api.getActiveCombat() : this.api.getCombatById(id)).subscribe({
      next: (combat) => this.recovered(lookup, combat),
      error: (error: unknown) => {
        const failure = classifyError(error);
        this.uiState.set({
          phase: 'error',
          error: failureMessage(failure),
          retry: uncertain(failure) ? lookup : undefined,
        });
      },
    });
  }

  private recovered({ id, reason }: Lookup, combat: CombatResponse | null): void {
    if (!combat) {
      if (reason === 'adventure') {
        this.uiState.set({
          phase: 'error',
          error: failureMessage({ status: 409, code: 'ACTIVE_ADVENTURE_EXISTS' }),
        });
        return;
      }
      this.playback.reset();
      this.confirmed.set(null);
      this.replaceId(null);
      this.uiState.set({
        phase: 'idle',
        notice:
          reason === 'enter'
            ? undefined
            : 'No se ha confirmado el inicio. Ahora no hay ningún combate activo. Puedes volver a intentarlo.',
      });
      return;
    }

    const previous = this.confirmed();
    const sameCombat = previous?.combatId === combat.combatId;
    this.confirmed.set(combat);
    this.playback.sync(combat);
    if (id === null) this.replaceId(combat.combatId);

    let notice: string | undefined;
    if (reason === 'stale') notice = 'El combate ha cambiado. Hemos actualizado la partida.';
    else if (reason === 'uncertain' && id)
      notice = 'No recibimos la respuesta de la acción. Hemos sincronizado el combate.';
    else if (reason !== 'enter')
      notice =
        id === null ? 'Hemos recuperado la partida en curso.' : 'Hemos sincronizado el combate.';
    if (sameCombat && previous.version !== combat.version) {
      this.playback.addNotice(
        'Se ha actualizado el combate. Pueden faltar acontecimientos en el registro.',
      );
    }
    this.uiState.set({ phase: combat.status === 'ACTIVE' ? 'ready' : 'finished', notice });
  }

  private write(id: string | null, request: Observable<CombatResponse>): void {
    this.uiState.set({ phase: 'submitting', creating: id === null });
    this.onRoute(request).subscribe({
      next: (combat) => {
        this.confirmed.set(combat);
        if (id === null) this.replaceId(combat.combatId);
        const done = () => {
          if (combat === this.confirmed())
            this.uiState.set({ phase: combat.status === 'ACTIVE' ? 'ready' : 'finished' });
        };
        if (combat.events.length) {
          this.uiState.set({ phase: 'replaying' });
          this.playback.play(combat, done);
        } else {
          this.playback.sync(combat);
          done();
        }
      },
      error: (error: unknown) => this.writeFailed(id, error),
    });
  }

  private writeFailed(id: string | null, error: unknown): void {
    const failure = classifyError(error);
    const { status, code } = failure;
    if (status === 422 && id) {
      const state = this.confirmed()?.state;
      const actor = state?.activeCombatantId
        ? state.combatants[state.activeCombatantId].name
        : 'El personaje';
      this.uiState.set({ phase: 'ready', error: rejectedAction(code, actor) });
      return;
    }
    if (status === 409) {
      if (id && (code === 'COMBAT_VERSION_CONFLICT' || code === 'COMBAT_ALREADY_FINISHED')) {
        this.read({ id, reason: 'stale' });
        return;
      }
      if (!id && (code === 'ACTIVE_COMBAT_EXISTS' || code === 'ACTIVE_ADVENTURE_EXISTS')) {
        this.read({ id, reason: code === 'ACTIVE_ADVENTURE_EXISTS' ? 'adventure' : 'existing' });
        return;
      }
    }
    if (uncertain(failure)) {
      this.read({ id, reason: 'uncertain' });
      return;
    }
    this.uiState.set({
      phase: 'error',
      error: failureMessage(failure),
      retry: status === 400 && code !== 'INVALID_COMBAT_ID' ? { id, reason: 'refresh' } : undefined,
    });
  }
}
