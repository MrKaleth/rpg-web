import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  catchError,
  defer,
  EMPTY,
  first,
  map,
  of,
  Subject,
  switchMap,
  type Subscription,
} from 'rxjs';
import { isUuid } from '../../../shared/uuid';
import { CampaignApiService } from '../data-access/campaign-api.service';
import type { CampaignDetail, DecisionReceipt } from '../models/campaign.model';
import {
  campaignError,
  invalidLink,
  readError,
  type CampaignReadError,
} from './campaign-read-error';
import {
  matches,
  readDecision,
  removeDecision,
  reserveDecision,
  type DecisionSlot,
  type PendingDecision,
} from './pending-decision';

type Phase =
  | 'loading'
  | 'ready'
  | 'submitting'
  | 'uncertain'
  | 'syncing'
  | 'historical'
  | 'checkpoint'
  | 'inactive'
  | 'error';
interface Resolution {
  intent: PendingDecision;
  result: 'saved' | 'rejected';
}
const conflicts = new Map([
  ['CAMPAIGN_VERSION_CONFLICT', 'La partida avanzó en otra solicitud.'],
  ['IDEMPOTENCY_KEY_REUSED', 'La solicitud corresponde a otra elección.'],
  ['NARRATIVE_NOT_AVAILABLE', 'Ya no hay decisiones disponibles en este punto.'],
  ['CAMPAIGN_NOT_ACTIVE', 'Esta partida ya no está activa.'],
  ['CHOICE_NOT_AVAILABLE', 'Esa elección ya no está disponible.'],
]);

function classify(run: CampaignDetail): Phase {
  if (!run.narrative) return 'historical';
  if (run.status !== 'ACTIVE') return 'inactive';
  return run.narrative.kind === 'CHECKPOINT' ? 'checkpoint' : 'ready';
}

interface Read {
  id: string;
  generation: number;
  repeated: boolean;
}

interface Attempt {
  generation: number;
  intent: PendingDecision;
  replay: boolean;
}

@Injectable()
export class CampaignDetailStore {
  private readonly api = inject(CampaignApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly reads = new Subject<Read | null>();
  private latest: Read | null = null;
  private active?: Attempt;
  private submission?: Subscription;
  private id = '';
  private minVersion = 0;
  private readonly epoch = signal(0);
  private readonly current = signal<CampaignDetail | null>(null);
  private readonly stage = signal<Phase>('loading');
  private readonly failure = signal<CampaignReadError | null>(null);
  private readonly slot = signal<DecisionSlot>({ kind: 'empty' });
  private readonly resolution = signal<Resolution | null>(null);
  private readonly resolvingPending = signal(false);
  private readonly conflict = signal<string | null>(null);

  readonly generation = this.epoch.asReadonly();
  readonly phase = this.stage.asReadonly();
  readonly run = this.current.asReadonly();
  readonly scene = computed(() => this.run()?.narrative ?? null);
  readonly paragraphs = computed(() => this.scene()?.paragraphs ?? []);
  readonly choices = computed(() => this.scene()?.choices ?? []);
  readonly recap = computed(() => this.scene()?.recap ?? []);
  readonly hero = computed(() => {
    const run = this.run();
    return run?.party.characters.find((hero) => hero.id === run.currentProtagonistId) ?? null;
  });
  readonly error = computed(() => this.failure()?.message ?? null);
  readonly recovery = computed(() => {
    const slot = this.slot();
    if (slot.kind === 'empty' || (!this.resolvingPending() && this.phase() === 'submitting'))
      return null;
    if (slot.kind === 'pending' && this.resolution()) return 'cleanup';
    return slot.kind;
  });
  readonly recoveryView = computed(() => {
    const kind = this.recovery();
    if (kind === 'pending') {
      if (this.phase() === 'submitting') return 'replaying';
      if (this.phase() === 'syncing') return 'refreshing';
    }
    if (!kind && this.resolvingPending() && this.phase() === 'syncing')
      return this.resolution()?.result ?? null;
    return kind;
  });
  readonly canRetry = computed(() => this.phase() === 'error' && !!this.failure()?.retryable);
  readonly canRefresh = computed(
    () =>
      this.phase() !== 'submitting' &&
      this.phase() !== 'syncing' &&
      this.phase() !== 'loading' &&
      (this.phase() !== 'error' || this.canRetry()),
  );
  readonly canReplay = computed(
    () => this.phase() === 'uncertain' && this.recovery() === 'pending',
  );
  readonly canChoose = computed(() => {
    const run = this.run(),
      hero = this.hero();
    return (
      this.phase() === 'ready' &&
      !this.recovery() &&
      !!run &&
      run.status === 'ACTIVE' &&
      run.version < 2147483647 &&
      this.scene()?.kind === 'SCENE' &&
      !!hero?.isProtagonist &&
      hero.partySlot === 0 &&
      hero.protagonistOrdinal !== null
    );
  });
  readonly notice = computed(() => {
    if (this.recovery() === 'cleanup')
      return this.resolution()?.result === 'saved'
        ? 'Tu elección se guardó, pero no se pudo retirar la solicitud de esta pestaña.'
        : 'La solicitud se rechazó, pero no se pudo retirar de esta pestaña.';
    const conflict = this.conflict();
    if (!conflict) return null;
    const message = conflicts.get(conflict);
    return this.phase() === 'ready'
      ? message + ' Hemos actualizado la escena. Revisa las opciones disponibles.'
      : (message ?? null);
  });
  readonly statusMessage = computed(() => {
    const view = this.recoveryView();
    if (view === 'cleanup') return 'Solicitud resuelta';
    if (view === 'unavailable') return 'Almacenamiento bloqueado';
    if (view === 'corrupt') return 'No se puede leer la decisión pendiente';
    if (view === 'replaying') return 'Comprobando tu decisión…';
    if (view === 'saved') return 'Tu elección se guardó. Actualizando la escena…';
    if (view === 'rejected') {
      const code = this.conflict();
      const reason =
        code === 'CAMPAIGN_VERSION_CONFLICT'
          ? 'La partida ha avanzado.'
          : (conflicts.get(code ?? '') ?? 'La solicitud se rechazó.');
      return reason + ' Actualizando la escena…';
    }
    switch (this.phase()) {
      case 'loading':
        return 'Cargando partida…';
      case 'submitting':
        return 'Guardando elección…';
      case 'syncing':
        return 'Actualizando partida…';
      case 'uncertain':
        return 'Decisión pendiente';
      default:
        return '';
    }
  });

  constructor() {
    this.reads
      .pipe(
        switchMap((read) =>
          read
            ? defer(() => this.api.detail(read.id)).pipe(
                first(),
                map((run) => ({ read, run })),
                catchError((error: unknown) => of({ read, error })),
              )
            : EMPTY,
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((result) => {
        const { read } = result;
        if (
          this.destroyRef.destroyed ||
          read !== this.latest ||
          read.generation !== this.generation() ||
          read.id !== this.id
        )
          return;
        this.latest = null;
        if ('error' in result) return this.readFailure(result.error);
        const { run } = result;
        if (run.campaignRunId !== read.id)
          return this.fail({
            message: 'La respuesta no corresponde a esta partida.',
            retryable: true,
          });
        if (run.version < this.minVersion) {
          if (!read.repeated) return this.request(true);
          return this.fail({
            message: 'No se pudo recuperar la última revisión de la partida.',
            retryable: true,
          });
        }
        this.minVersion = run.version;
        this.current.set(run);
        this.stage.set(this.recovery() ? 'uncertain' : classify(run));
        this.resolvingPending.set(false);
        if (!this.recovery()) this.resolution.set(null);
      });
  }

  open(raw: string): void {
    const id = raw.toLowerCase();
    if (this.id === id) return;
    this.id = id;
    this.minVersion = 0;
    this.resolution.set(null);
    this.slot.set({ kind: 'empty' });
    this.restore();
  }

  restore(): void {
    this.epoch.update((n) => n + 1);
    this.active = undefined;
    this.submission?.unsubscribe();
    this.cancelRead();
    this.current.set(null);
    this.conflict.set(null);
    this.resolvingPending.set(false);
    this.observeSlot(isUuid(this.id) ? readDecision(this.id) : { kind: 'empty' });
    this.sync();
  }

  private cancelRead(): void {
    this.latest = null;
    this.reads.next(null);
  }

  private sync(): void {
    this.failure.set(null);
    this.stage.set(this.run() ? 'syncing' : 'loading');
    this.request(false);
  }

  refresh(): void {
    if (!this.canRefresh()) return;
    if (this.slot().kind === 'unavailable') this.observeSlot(readDecision(this.id));
    this.sync();
  }

  private request(repeated: boolean): void {
    if (!isUuid(this.id)) return this.fail(invalidLink);
    this.latest = { id: this.id, generation: this.generation(), repeated };
    this.reads.next(this.latest);
  }

  private readFailure(error: unknown): void {
    const status = campaignError(error, 'detail')?.status;
    if (status === 403 || status === 404) this.denyAccess();
    const problem = readError(error, 'detail');
    if (this.resolution()?.result === 'saved' && problem.retryable) {
      this.fail({
        message: 'Tu elección se guardó. No se pudo cargar la escena.',
        retryable: true,
      });
    } else this.fail(problem);
  }

  private fail(error: CampaignReadError): void {
    this.failure.set(error);
    this.stage.set('error');
  }

  retry(): void {
    if (this.canRetry()) this.refresh();
  }

  choose(generation: number, expectedVersion: number, choiceId: string): void {
    const run = this.run();
    if (
      this.destroyRef.destroyed ||
      !this.canChoose() ||
      generation !== this.generation() ||
      run?.campaignRunId !== this.id ||
      run.version !== expectedVersion ||
      this.active ||
      !this.choices().some((c) => c.choiceId === choiceId && c.enabled)
    )
      return;
    this.resolvingPending.set(false);
    this.lock();
    const intent = reserveDecision(this.id, { expectedVersion, choiceId });
    if (!intent) return this.storageError();
    this.slot.set({ kind: 'pending', intent });
    this.send(intent, false);
  }

  retryPending(): void {
    const slot = this.slot();
    if (this.destroyRef.destroyed || !this.canReplay() || slot.kind !== 'pending') return;
    this.resolvingPending.set(true);
    this.lock();
    const current = readDecision(this.id);
    if (!matches(current, slot.intent)) {
      this.observeSlot(current);
      return this.sync();
    }
    this.send(slot.intent, true);
  }

  private lock(): void {
    this.stage.set('submitting');
    this.cancelRead();
    this.failure.set(null);
    this.conflict.set(null);
  }

  private storageError(): void {
    this.slot.set({ kind: 'unavailable' });
    this.fail({
      message:
        'No se pudo verificar la solicitud en esta pestaña. Revisa el almacenamiento y actualiza la partida.',
      retryable: true,
    });
  }

  private send(intent: PendingDecision, replay: boolean): void {
    const attempt = { generation: this.generation(), intent, replay };
    this.active = attempt;
    this.submission = defer(() =>
      this.api.decide(intent.campaignRunId, intent.payload, intent.requestKey),
    )
      .pipe(first(), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (receipt) => this.accept(attempt, receipt),
        error: (error: unknown) => this.reject(attempt, error),
      });
  }

  // Cada suscripción tiene identidad propia, incluso dos transportes de la misma intención.
  private finish(attempt: Attempt): boolean {
    if (
      this.destroyRef.destroyed ||
      this.active !== attempt ||
      attempt.generation !== this.generation() ||
      attempt.intent.campaignRunId !== this.id ||
      !matches(this.slot(), attempt.intent)
    )
      return false;
    this.active = undefined;
    return true;
  }

  private accept(attempt: Attempt, receipt: DecisionReceipt): void {
    if (!this.finish(attempt)) return;
    // El servicio ya ha cotejado los seis campos con esta petición.
    this.minVersion = Math.max(this.minVersion, receipt.versionAfter);
    this.settle(attempt.intent, 'saved');
    this.sync();
  }

  private reject(attempt: Attempt, error: unknown): void {
    if (!this.finish(attempt)) return;
    const failure = campaignError(error, 'decision');
    if (failure && conflicts.has(failure.code)) {
      this.conflict.set(failure.code);
      this.settle(attempt.intent, 'rejected');
      return this.sync();
    }
    if (failure && [400, 403, 404].includes(failure.status)) {
      if (!attempt.replay) this.settle(attempt.intent, 'rejected');
      if (failure.status !== 400) this.denyAccess(attempt.replay ? attempt.intent : undefined);
      return this.fail(readError(error, 'decision'));
    }
    if (failure?.code === 'CAMPAIGN_STATE_INCONSISTENT')
      return this.fail(readError(error, 'decision'));
    this.stage.set('uncertain');
  }

  private denyAccess(replayed?: PendingDecision): void {
    this.current.set(null);
    this.conflict.set(null);
    // Solo se permite abandonar el seguimiento local de la misma K1 incierta.
    if (!replayed || !matches(readDecision(this.id), replayed)) this.slot.set({ kind: 'empty' });
  }

  private observeSlot(next: DecisionSlot): void {
    const known = this.resolution();
    if (
      next.kind === 'corrupt' ||
      (next.kind === 'pending' && (!known || !matches(next, known.intent)))
    ) {
      this.resolution.set(null);
      this.conflict.set(null);
    }
    this.slot.set(next);
  }

  private settle(intent: PendingDecision, result: Resolution['result']): void {
    this.resolution.set({ intent, result });
    this.removeCurrent();
  }

  private removeCurrent(): boolean {
    const result = removeDecision(this.id, this.slot());
    switch (result.kind) {
      case 'absent':
      case 'removed':
        this.slot.set({ kind: 'empty' });
        return true;
      case 'replaced':
        this.observeSlot({ kind: 'pending', intent: result.intent });
        return true;
      case 'corrupt':
        this.observeSlot(result);
        return true;
      case 'unavailable':
        this.slot.set({ kind: 'unavailable' });
        return true;
      case 'remove-failed':
        return false;
    }
  }

  retryCleanup(): void {
    if (this.destroyRef.destroyed || this.recovery() !== 'cleanup' || this.active || this.latest)
      return;
    if (this.removeCurrent()) this.sync();
  }

  discardPending(): void {
    const recovery = this.recovery();
    if (
      this.destroyRef.destroyed ||
      this.latest ||
      this.active ||
      (recovery !== 'pending' && recovery !== 'corrupt')
    )
      return;
    this.conflict.set(null);
    if (!this.removeCurrent()) return this.storageError();
    this.sync();
  }
}
