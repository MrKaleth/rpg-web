import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { fromEvent, take, type Subscription } from 'rxjs';
import { classifyError, uncertain, type RequestError } from '../../../shared/http/request-error';
import { CampaignApiService } from '../data-access/campaign-api.service';
import type { Campaign, ClassId } from '../models/campaign.model';
import { normalizeProtagonistName } from '../models/protagonist-name';
import { readError } from './campaign-read-error';
import {
  pendingCreation,
  readPending,
  removePending,
  savePending,
  type PendingCreation,
} from './pending-creation';

type CreationState =
  | { phase: 'editing' | 'sending' }
  | { phase: 'uncertain' | 'error'; error: string }
  | { phase: 'confirmed'; id: string; error?: string };

function rejection({ status, code }: RequestError): string {
  switch (status) {
    case 403:
      return 'El acceso de desarrollo está deshabilitado.';
    case 404:
      return code === 'DEV_USER_NOT_FOUND'
        ? 'No se encontró la cuenta de desarrollo.'
        : 'La campaña ya no está disponible. Vuelve a consultar las campañas.';
    case 409:
      return code === 'IDEMPOTENCY_KEY_REUSED'
        ? 'Esta solicitud ya se utilizó con otros datos. Consulta tus partidas antes de continuar.'
        : 'La campaña ha cambiado. Revisa la versión disponible antes de crear tu partida.';
    case 422:
      return 'Esa clase ya no está disponible en esta campaña. Elige otra clase.';
    default:
      return 'La solicitud no es válida. Revisa el nombre y la clase.';
  }
}

@Injectable()
export class CampaignCreationStore {
  private readonly api = inject(CampaignApiService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly state = signal<CreationState>({ phase: 'editing' });
  private readonly form = signal<{ name: string; classId: ClassId | null }>({
    name: '',
    classId: null,
  });
  private pending: PendingCreation | null = null;
  private catalogRequest?: Subscription;
  private submission?: Subscription;

  readonly campaign = signal<Campaign | null>(null);
  readonly loading = signal(false);
  readonly catalogError = signal<string | null>(null);
  readonly storageWarning = signal(false);
  readonly discarded = signal(false);
  readonly name = computed(() => this.form().name);
  readonly classId = computed(() => this.form().classId);
  readonly phase = computed(() => this.state().phase);
  readonly error = computed(() => {
    const state = this.state();
    return 'error' in state ? (state.error ?? null) : null;
  });
  readonly confirmedId = computed(() => {
    const state = this.state();
    return state.phase === 'confirmed' ? state.id : null;
  });

  constructor() {
    this.restore();
    // Al congelar la página, el servidor puede seguir trabajando en la solicitud.
    fromEvent<PageTransitionEvent>(window, 'pagehide')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (event.persisted) this.submission?.unsubscribe();
      });
    fromEvent<PageTransitionEvent>(window, 'pageshow')
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((event) => {
        if (event.persisted && !this.confirmedId()) this.restore();
      });
  }

  private restore(): void {
    this.submission?.unsubscribe();
    this.catalogRequest?.unsubscribe();
    const saved = readPending();
    if (saved === 'unavailable') this.storageWarning.set(true);
    if (saved === 'corrupt') {
      this.pending = null;
      this.state.set({ phase: 'editing' });
      this.loading.set(false);
      this.campaign.set(null);
      this.catalogError.set('El borrador estaba dañado. Vuelve a cargar las campañas.');
      return;
    }
    // Si la pestaña no pudo escribir el borrador, conservar su copia en memoria al volver.
    if (saved !== 'unavailable' && (saved || !this.storageWarning())) this.pending = saved;
    if (this.pending) {
      this.form.set({ ...this.pending.payload.protagonist });
      this.state.set({ phase: 'uncertain', error: 'La primera solicitud pudo haberse guardado.' });
    } else {
      this.state.set({ phase: 'editing' });
    }
    this.reloadCatalog();
  }

  reloadCatalog(): void {
    this.catalogRequest?.unsubscribe();
    this.campaign.set(null);
    this.catalogError.set(null);
    this.loading.set(true);
    this.catalogRequest = this.api
      .catalog()
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (catalog) => {
          this.loading.set(false);
          const campaign = catalog[0];
          if (!campaign?.classes.length) {
            this.catalogError.set('No hay campañas disponibles para crear una partida.');
            return;
          }
          this.campaign.set(campaign);
          if (this.classId() === null)
            this.form.update((form) => ({ ...form, classId: campaign.classes[0].classId }));
        },
        error: (error: unknown) => {
          this.loading.set(false);
          this.catalogError.set(readError(error).message);
        },
      });
  }

  setName(name: string): void {
    if (name === this.name() || !this.edit()) return;
    this.form.update((form) => ({ ...form, name }));
  }

  setClass(classId: ClassId): void {
    if (
      classId === this.classId() ||
      !this.campaign()?.classes.some((item) => item.classId === classId) ||
      !this.edit()
    )
      return;
    this.form.update((form) => ({ ...form, classId }));
  }

  private edit(): boolean {
    if (this.phase() === 'sending' || this.phase() === 'confirmed') return false;
    if (this.pending) {
      if (!this.clear(this.pending)) return false;
      this.discarded.set(true);
    }
    this.state.set({ phase: 'editing' });
    return true;
  }

  discardPending(): void {
    if (this.phase() === 'uncertain') this.edit();
  }

  cancel(): void {
    if (this.confirmedId()) return;
    if (this.pending) {
      this.submission?.unsubscribe();
      if (!this.clear(this.pending)) return;
      this.discarded.set(true);
    }
    this.state.set({ phase: 'editing' });
    void this.router.navigate(['/campaigns'], { info: { discardedCreation: this.discarded() } });
  }

  submit(): void {
    if (this.phase() !== 'editing' && this.phase() !== 'error') return;
    const campaign = this.campaign();
    if (!campaign) return;
    const name = normalizeProtagonistName(this.name());
    const classId = this.classId();
    if (!name || !classId || !campaign.classes.some((item) => item.classId === classId)) {
      this.state.set({ phase: 'error', error: 'Revisa el nombre y elige una clase disponible.' });
      return;
    }
    const { campaignId, contentVersion } = campaign;
    let key: string;
    try {
      key = crypto.randomUUID();
    } catch {
      this.state.set({
        phase: 'error',
        error: 'No se pudo generar una clave segura en este navegador.',
      });
      return;
    }
    this.send(pendingCreation(key, { campaignId, contentVersion, protagonist: { name, classId } }));
  }

  retryPending(): void {
    if (this.phase() === 'uncertain' && this.pending) this.send(this.pending);
  }

  private send(intent: PendingCreation): void {
    this.state.set({ phase: 'sending' });
    const saved = savePending(intent);
    if (saved === 'changed') return this.restore();
    this.storageWarning.set(saved === 'unavailable');
    this.pending = intent;
    this.form.set({ ...intent.payload.protagonist });
    this.submission = this.api
      .create(intent.payload, intent.key)
      .pipe(take(1), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ campaignRunId }) => {
          if (this.clear(intent)) void this.openConfirmed(campaignRunId);
        },
        error: (error: unknown) => {
          if (this.pending !== intent) return;
          const failure = classifyError(error);
          if (uncertain(failure)) {
            this.state.set({
              phase: 'uncertain',
              error: 'Se perdió la confirmación. La partida podría estar guardada.',
            });
            return;
          }
          if (!this.clear(intent)) return;
          this.state.set({ phase: 'error', error: rejection(failure) });
          if (failure.code === 'CAMPAIGN_CONTENT_CHANGED') this.reloadCatalog();
        },
      });
  }

  private async openConfirmed(id: string): Promise<void> {
    this.state.set({ phase: 'confirmed', id });
    const moved = await this.router
      .navigate(['/campaigns', id], { replaceUrl: true })
      .catch(() => false);
    if (!moved && !this.destroyRef.destroyed && this.confirmedId() === id)
      this.state.set({
        phase: 'confirmed',
        id,
        error: 'La partida se guardó, pero no se pudo abrir.',
      });
  }

  private clear(expected: PendingCreation): boolean {
    if (this.pending !== expected) return false;
    const result = removePending(expected);
    if (result === 'changed') {
      this.restore();
      return false;
    }
    if (result === 'unavailable') this.storageWarning.set(true);
    this.pending = null;
    return true;
  }
}
