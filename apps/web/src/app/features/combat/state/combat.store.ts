import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { type Observable, Subject, takeUntil } from 'rxjs';
import { classifyError, type RequestError, uncertain } from '../../../shared/http/request-error';
import { isUuid } from '../../../shared/uuid';
import { AdventureApiService } from '../../adventures/data-access/adventure-api.service';
import type { AdventureRunResponseDto } from '../../adventures/models/adventure.model';
import { CombatApiService } from '../data-access/combat-api.service';
import type { CombatResponse, UseAbility } from '../models/combat.model';
import { CombatPlaybackService } from '../playback/combat-playback.service';
import { failureMessage, rejectedAction } from './combat-errors';

type Selection =
  | { type: 'USE_ABILITY'; abilityId: string; targetId: string | null }
  | { type: 'END_TURN' }
  | { type: 'ABANDON' };

type Reason = 'enter' | 'stale' | 'existing' | 'partyChanged' | 'uncertain' | 'refresh';
type Lookup = ({ id: string | null } | { runId: string | null }) & { reason: Reason };

type CombatUiState =
  | { phase: 'loading' | 'replaying' | 'abandoning' }
  | { phase: 'syncing'; notice?: string }
  | { phase: 'submitting'; creating: boolean }
  | { phase: 'ready'; selection?: Selection; notice?: string; error?: string }
  | { phase: 'idle' | 'finished'; notice?: string }
  | { phase: 'between'; run: AdventureRunResponseDto; notice?: string }
  | { phase: 'error'; error: string; retry?: Lookup };

const uncertainWrite = 'No recibimos confirmación. El servidor pudo haber guardado tu decisión.';

function isIndividual({ ability }: UseAbility): boolean {
  return ability.targeting === 'SINGLE_ALLY' || ability.targeting === 'SINGLE_ENEMY';
}

@Injectable()
export class CombatStore {
  private readonly api = inject(CombatApiService);
  private readonly adventures = inject(AdventureApiService);
  private readonly playback = inject(CombatPlaybackService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly routeChanged = new Subject<void>();
  private routeId: string | null | undefined;

  private readonly confirmed = signal<CombatResponse | null>(null);
  private readonly uiState = signal<CombatUiState>({ phase: 'loading' });
  readonly confirmedCombat = this.confirmed.asReadonly();
  readonly phase = computed(() => this.uiState().phase);
  readonly pendingRun = computed(() => {
    const ui = this.uiState();
    return ui.phase === 'between' ? ui.run : null;
  });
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
  readonly canAbandon = computed(() => {
    const combat = this.confirmed();
    return (
      this.phase() === 'ready' &&
      combat?.status === 'ACTIVE' &&
      combat.runPhase === 'IN_COMBAT' &&
      combat.isLastCombat
    );
  });
  readonly confirmingAbandon = computed(() => this.selection()?.type === 'ABANDON');
  readonly canAct = computed(
    () =>
      this.phase() === 'ready' &&
      !this.confirmingAbandon() &&
      this.confirmed()?.status === 'ACTIVE' &&
      this.confirmed()?.state.phase === 'AWAITING_ACTION',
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

  enter(id: string | null, initial: CombatResponse | null = null): void {
    // replaceUrl también emite queryParamMap en la misma instancia de página.
    if (id === this.routeId) return;
    this.routeId = id;
    this.routeChanged.next();
    this.playback.reset();
    this.confirmed.set(null);
    if (id !== null && !isUuid(id)) {
      this.uiState.set({
        phase: 'error',
        error: failureMessage({ status: 400, code: 'INVALID_COMBAT_ID' }),
      });
      return;
    }
    if (initial && initial.combatId === id) this.accept(initial);
    else this.read({ id, reason: 'enter' });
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
    const combat = this.confirmed();
    const anotherTraining =
      this.phase() === 'finished' &&
      combat?.adventureType === 'TRAINING' &&
      (combat.status === 'VICTORY' || combat.status === 'DEFEAT');
    if (this.phase() !== 'idle' && !anotherTraining) return;
    this.write(null, this.api.createCombat());
  }

  requestAbandon(): void {
    if (this.canAbandon()) this.uiState.set({ phase: 'ready', selection: { type: 'ABANDON' } });
  }

  abandon(): void {
    const combat = this.confirmed();
    if (!combat || !this.canAbandon() || !this.confirmingAbandon()) return;
    this.uiState.set({ phase: 'abandoning' });
    const runId = combat.adventureRunId;
    this.onRoute(
      this.adventures.abandon(runId, {
        expectedLastCombatId: combat.combatId,
        expectedCombatVersion: combat.version,
      }),
    ).subscribe({
      next: (run) => {
        const last = run.lastCombat;
        if (
          run.id !== runId ||
          run.runPhase !== 'ABANDONED' ||
          last.id !== combat.combatId ||
          last.status !== 'ABANDONED'
        ) {
          this.read({ runId, reason: 'uncertain' });
          return;
        }
        // El abandono confirmado conserva el snapshot. La API ya no ofrece actor ni acciones.
        this.accept({
          ...combat,
          runPhase: run.runPhase,
          status: last.status,
          version: last.version,
          state: { ...combat.state, activeCombatantId: null },
          availableActions: [],
          events: [],
        });
      },
      error: (error: unknown) => {
        const failure = classifyError(error);
        if (failure.status === 409 && failure.code === 'ADVENTURE_STATE_CONFLICT') {
          this.read({ runId, reason: 'stale' });
        } else if (uncertain(failure)) {
          this.read({ runId, reason: 'uncertain' });
        } else {
          this.failed({ runId, reason: 'refresh' }, failure);
        }
      },
    });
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
    const { reason } = lookup;
    if (reason !== 'enter') this.playback.cancel();
    this.uiState.set(
      reason === 'enter'
        ? { phase: 'loading' }
        : { phase: 'syncing', notice: reason === 'uncertain' ? uncertainWrite : undefined },
    );
    const error = (cause: unknown) => this.failed(lookup, classifyError(cause));
    if ('runId' in lookup) {
      const request =
        lookup.runId === null ? this.adventures.active() : this.adventures.getById(lookup.runId);
      this.onRoute(request).subscribe({
        next: (run) => this.recoveredRun(reason, run),
        error,
      });
      return;
    }
    const { id } = lookup;
    this.onRoute(id === null ? this.api.getActiveCombat() : this.api.getCombatById(id)).subscribe({
      next: (combat) => {
        if (combat) this.recovered(reason, combat);
        else this.read({ runId: null, reason });
      },
      error,
    });
  }

  private failed(lookup: Lookup, failure: RequestError): void {
    const prefix = lookup.reason === 'uncertain' ? uncertainWrite + ' ' : '';
    this.uiState.set({
      phase: 'error',
      error: prefix + failureMessage(failure),
      retry:
        uncertain(failure) || (failure.status === 400 && failure.code === 'INVALID_REQUEST')
          ? lookup
          : undefined,
    });
  }

  private recoveredRun(reason: Reason, run: AdventureRunResponseDto | null): void {
    if (run && run.runPhase !== 'BETWEEN_ENCOUNTERS') {
      // Puede haber empezado otro encuentro entre las lecturas. El resumen no contiene el tablero.
      this.read({ id: run.lastCombat.id, reason });
      return;
    }
    this.playback.reset();
    this.confirmed.set(null);
    this.replaceId(null);
    const notice =
      reason === 'partyChanged'
        ? 'El grupo ha cambiado.'
        : reason === 'uncertain'
          ? uncertainWrite
          : undefined;
    if (run) {
      this.uiState.set({
        phase: 'between',
        run,
        notice,
      });
    } else {
      this.uiState.set({
        phase: 'idle',
        notice:
          reason === 'enter'
            ? undefined
            : (notice ? notice + ' ' : '') +
              'Ahora no hay ninguna aventura activa. Puedes iniciar otro entrenamiento.',
      });
    }
  }

  private recovered(reason: Reason, combat: CombatResponse): void {
    const previous = this.confirmed();
    const sameCombat = previous?.combatId === combat.combatId;
    this.confirmed.set(combat);
    this.playback.sync(combat);
    this.replaceId(combat.combatId);

    let notice: string | undefined;
    if (reason === 'stale') notice = 'El combate ha cambiado. Hemos actualizado la partida.';
    else if (reason === 'uncertain') notice = uncertainWrite + ' Hemos sincronizado el combate.';
    else if (reason === 'existing' || reason === 'partyChanged')
      notice = 'Hemos recuperado la partida en curso.';
    else if (reason === 'refresh') notice = 'Hemos sincronizado el combate.';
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
      next: (combat) => this.accept(combat),
      error: (error: unknown) => this.writeFailed(id, error),
    });
  }

  private accept(combat: CombatResponse): void {
    this.confirmed.set(combat);
    this.replaceId(combat.combatId);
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
      if (id === null && code === 'ADVENTURE_STATE_CONFLICT') {
        this.read({ runId: null, reason: 'partyChanged' });
        return;
      }
      if (id && (code === 'COMBAT_VERSION_CONFLICT' || code === 'COMBAT_ALREADY_FINISHED')) {
        this.read({ id, reason: 'stale' });
        return;
      }
      if (!id && (code === 'ACTIVE_COMBAT_EXISTS' || code === 'ACTIVE_ADVENTURE_EXISTS')) {
        this.read(
          code === 'ACTIVE_ADVENTURE_EXISTS'
            ? { runId: null, reason: 'existing' }
            : { id, reason: 'existing' },
        );
        return;
      }
    }
    if (uncertain(failure)) {
      this.read(id ? { id, reason: 'uncertain' } : { runId: null, reason: 'uncertain' });
      return;
    }
    this.failed({ id, reason: 'refresh' }, failure);
  }
}
