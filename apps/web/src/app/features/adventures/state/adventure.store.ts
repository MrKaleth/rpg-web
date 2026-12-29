import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { from, type Observable, of, Subject, switchMap, takeUntil } from 'rxjs';
import { classifyError, uncertain, type RequestError } from '../../../shared/http/request-error';
import { isUuid } from '../../../shared/uuid';
import { AdventureApiService, InvalidRewardData } from '../data-access/adventure-api.service';
import { encounterInfo } from '../encounter-navigation';
import type {
  AdventureDto,
  AdventureRunResponseDto,
  EncounterResponseDto,
  RunDecision,
} from '../models/adventure.model';

interface Lookup {
  id: string | null;
  reason: 'enter' | 'conflict' | 'partyChanged' | 'uncertain' | 'navigation' | 'refresh';
}

type AdventureUiState =
  | { phase: 'loading' | 'continuing' | 'abandoning' }
  | { phase: 'catalog'; notice?: string; error?: string }
  | { phase: 'run'; confirming?: boolean; notice?: string; error?: string }
  | { phase: 'starting'; id: string }
  | { phase: 'syncing'; notice?: string }
  | { phase: 'error'; error: string; retry?: Lookup };

function expected({ lastCombat }: AdventureRunResponseDto): RunDecision {
  return { expectedLastCombatId: lastCombat.id, expectedCombatVersion: lastCombat.version };
}

const rewardError =
  'No se pudieron recuperar las recompensas de esta aventura. Vuelve a consultar la partida.';

function failureMessage({ status, code }: RequestError): string {
  switch (status) {
    case 400:
      return 'La solicitud de aventura no es válida.';
    case 403:
      return 'El acceso al entorno de desarrollo está deshabilitado.';
    case 404:
      return 'No se ha encontrado la aventura solicitada.';
    case 500:
      if (code === 'INVALID_REWARD_RECEIPT' || code === 'REWARD_STATE_INCONSISTENT')
        return rewardError;
      return 'El servidor no pudo recuperar la aventura.';
    case 503:
      return 'El servicio de aventuras no está disponible temporalmente.';
    default:
      return 'No se pudo conectar con el servidor. Comprueba la conexión.';
  }
}

const unconfirmed = 'La operación pudo haberse guardado sin que llegara la respuesta.';

@Injectable()
export class AdventureStore {
  private readonly api = inject(AdventureApiService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly routeChanged = new Subject<void>();
  private routeId: string | null | undefined;

  private readonly ui = signal<AdventureUiState>({ phase: 'loading' });
  private readonly content = signal<AdventureRunResponseDto | AdventureDto[] | null>(null);
  readonly phase = computed(() => this.ui().phase);
  readonly catalog = computed(() => {
    const content = this.content();
    return Array.isArray(content) ? content : [];
  });
  readonly run = computed(() => {
    const content = this.content();
    return Array.isArray(content) ? null : content;
  });
  readonly startingId = computed(() => {
    const ui = this.ui();
    return ui.phase === 'starting' ? ui.id : null;
  });
  readonly error = computed(() => {
    const ui = this.ui();
    return 'error' in ui ? (ui.error ?? null) : null;
  });
  readonly notice = computed(() => {
    const ui = this.ui();
    return 'notice' in ui ? (ui.notice ?? null) : null;
  });
  readonly canRetry = computed(() => {
    const ui = this.ui();
    return ui.phase === 'error' && !!ui.retry;
  });
  readonly abandonPending = computed(() => {
    const ui = this.ui();
    return ui.phase === 'run' && !!ui.confirming;
  });
  readonly canStart = computed(() => this.phase() === 'catalog');
  readonly canContinue = computed(
    () =>
      this.phase() === 'run' &&
      !this.abandonPending() &&
      !!this.run()?.operations.includes('CONTINUE'),
  );
  readonly canAbandon = computed(
    () => this.phase() === 'run' && !!this.run()?.operations.includes('ABANDON'),
  );

  enter(id: string | null): void {
    if (this.routeId === id) return;
    this.routeId = id;
    this.routeChanged.next();
    this.content.set(null);
    if (id !== null && !isUuid(id)) {
      this.ui.set({ phase: 'error', error: 'El enlace de aventura no es válido.' });
      return;
    }
    this.read({ id, reason: 'enter' });
  }

  retry(): void {
    const ui = this.ui();
    if (ui.phase === 'error' && ui.retry) this.read(ui.retry);
  }

  start(adventureId: string): void {
    if (!this.canStart() || !this.catalog().some((item) => item.adventureId === adventureId))
      return;
    this.ui.set({ phase: 'starting', id: adventureId });
    this.open(this.api.start(adventureId), null);
  }

  continue(): void {
    const run = this.run();
    if (!run || !this.canContinue()) return;
    this.ui.set({ phase: 'continuing' });
    this.open(this.api.continue(run.id, expected(run)), run.id);
  }

  requestAbandon(): void {
    if (this.canAbandon()) this.ui.set({ phase: 'run', confirming: true });
  }

  cancel(): void {
    if (this.abandonPending()) this.ui.set({ phase: 'run' });
  }

  confirmAbandon(): void {
    const run = this.run();
    if (!run || !this.canAbandon() || !this.abandonPending()) return;
    this.ui.set({ phase: 'abandoning' });
    this.onRoute(this.api.abandon(run.id, expected(run))).subscribe({
      next: (result) => this.present(result),
      error: (error: unknown) => this.writeFailed(run.id, error),
    });
  }

  private onRoute<T>(request: Observable<T>): Observable<T> {
    return request.pipe(takeUntil(this.routeChanged), takeUntilDestroyed(this.destroyRef));
  }

  private read(lookup: Lookup): void {
    const { id, reason } = lookup;
    this.ui.set(
      reason === 'enter'
        ? { phase: 'loading' }
        : { phase: 'syncing', notice: reason === 'uncertain' ? unconfirmed : undefined },
    );
    const request =
      id === null
        ? this.api.active().pipe(switchMap((run) => (run ? of(run) : this.api.catalog())))
        : this.api.getById(id);
    this.onRoute(request).subscribe({
      next: (content) => {
        let notice: string | undefined;
        if (reason === 'conflict')
          notice = Array.isArray(content)
            ? 'No hay ninguna aventura activa.'
            : 'La aventura ha cambiado. Hemos actualizado la partida.';
        if (reason === 'partyChanged')
          notice = Array.isArray(content)
            ? 'El grupo ha cambiado. Elige de nuevo una aventura.'
            : 'El grupo ha cambiado. Hemos recuperado la aventura activa.';
        if (reason === 'uncertain') notice = unconfirmed + ' Hemos consultado el estado actual.';
        if (reason === 'navigation')
          notice = 'No se pudo abrir el combate. Hemos recuperado la aventura.';
        this.present(content, notice);
      },
      error: (error: unknown) => {
        const failure = classifyError(error);
        const message = error instanceof InvalidRewardData ? rewardError : failureMessage(failure);
        this.content.set(null);
        this.ui.set({
          phase: 'error',
          error: reason === 'uncertain' ? unconfirmed + ' ' + message : message,
          retry: uncertain(failure) ? lookup : undefined,
        });
      },
    });
  }

  private present(content: AdventureRunResponseDto | AdventureDto[], notice?: string): void {
    this.content.set(content);
    this.ui.set({ phase: Array.isArray(content) ? 'catalog' : 'run', notice });
    const id = Array.isArray(content) ? null : content.id;
    if (id === this.routeId) return;
    // Al reflejar el intento confirmado, la misma página volverá a recibir el parámetro.
    this.routeId = id;
    void this.router.navigate(['/adventures'], {
      queryParams: id ? { run: id } : {},
      replaceUrl: true,
    });
  }

  private open(request: Observable<EncounterResponseDto>, id: string | null): void {
    this.onRoute(request).subscribe({
      next: (response) => {
        // La confirmación ya está guardada. Si la navegación falla solo se repite la lectura.
        const recover = () => this.read({ id: response.run.id, reason: 'navigation' });
        const navigation = this.router.navigate(['/combat'], {
          queryParams: { id: response.combat.combatId },
          info: encounterInfo(response),
        });
        this.onRoute(from(navigation)).subscribe({
          next: (moved) => {
            if (!moved) recover();
          },
          error: recover,
        });
      },
      error: (error: unknown) => this.writeFailed(id, error),
    });
  }

  private writeFailed(id: string | null, error: unknown): void {
    const failure = classifyError(error);
    if (failure.status === 409) {
      const partyChanged = id === null && failure.code === 'ADVENTURE_STATE_CONFLICT';
      this.read({ id, reason: partyChanged ? 'partyChanged' : 'conflict' });
      return;
    }
    if (uncertain(failure)) {
      this.read({ id, reason: 'uncertain' });
      return;
    }
    if (failure.status === 422) {
      this.ui.set({
        phase: id ? 'run' : 'catalog',
        error:
          failure.code === 'PARTY_NOT_READY'
            ? 'El grupo no está preparado. Revisa Mi grupo antes de empezar.'
            : 'No se puede realizar esa operación. Revisa las opciones de la aventura.',
      });
      return;
    }
    this.content.set(null);
    this.ui.set({
      phase: 'error',
      error: failureMessage(failure),
      retry: failure.status === 400 ? { id, reason: 'refresh' } : undefined,
    });
  }
}
