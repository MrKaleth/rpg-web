import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, map, of, Subject, switchMap } from 'rxjs';
import { isUuid } from '../../../shared/uuid';
import { CampaignApiService } from '../data-access/campaign-api.service';
import type { CampaignDetail } from '../models/campaign.model';
import { invalidLink, readError, type CampaignReadError } from './campaign-read-error';

type Detail =
  | { phase: 'loading' }
  | { phase: 'error'; error: CampaignReadError }
  | { phase: 'ready'; run: CampaignDetail };

@Injectable()
export class CampaignDetailStore {
  private readonly api = inject(CampaignApiService);
  private readonly reads = new Subject<string>();
  private readonly state = signal<Detail>({ phase: 'loading' });
  private id = '';
  readonly detail = this.state.asReadonly();
  readonly canRetry = computed(() => {
    const state = this.state();
    return state.phase === 'error' && state.error.retryable;
  });

  constructor() {
    // Solo la suscripción vigente publica resultados. No hay finalizadores que muten la vista.
    this.reads
      .pipe(
        switchMap((id) => {
          this.state.set({ phase: 'loading' });
          if (!isUuid(id)) return of<Detail>({ phase: 'error', error: invalidLink });
          return this.api.detail(id).pipe(
            map((run): Detail => {
              if (run.campaignRunId !== id) throw new Error('Unexpected campaign run');
              return { phase: 'ready', run };
            }),
            catchError((error: unknown) => of<Detail>({ phase: 'error', error: readError(error) })),
          );
        }),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe((state) => this.state.set(state));
  }

  open(id: string): void {
    this.id = id;
    this.refresh();
  }

  refresh(): void {
    this.reads.next(this.id);
  }

  retry(): void {
    if (this.canRetry()) this.refresh();
  }
}
