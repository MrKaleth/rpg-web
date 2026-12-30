import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, forkJoin, map, of, startWith, Subject, switchMap } from 'rxjs';
import { CampaignApiService } from '../data-access/campaign-api.service';
import type { Campaign, CampaignSummary } from '../models/campaign.model';
import { readError, type CampaignReadError } from './campaign-read-error';

type Library =
  | { phase: 'loading' }
  | { phase: 'error'; error: CampaignReadError }
  | { phase: 'ready'; campaigns: readonly Campaign[]; runs: readonly CampaignSummary[] };

@Injectable()
export class CampaignsStore {
  private readonly api = inject(CampaignApiService);
  private readonly reloads = new Subject<void>();
  private readonly state = signal<Library>({ phase: 'loading' });
  readonly library = this.state.asReadonly();
  readonly canRetry = computed(() => {
    const state = this.state();
    return state.phase === 'error' && state.error.retryable;
  });

  constructor() {
    this.reloads
      .pipe(
        startWith(undefined),
        switchMap(() => {
          this.state.set({ phase: 'loading' });
          return forkJoin({ campaigns: this.api.catalog(), runs: this.api.list() }).pipe(
            map((data): Library => ({ phase: 'ready', ...data })),
            catchError((error: unknown) =>
              of<Library>({ phase: 'error', error: readError(error) }),
            ),
          );
        }),
        takeUntilDestroyed(inject(DestroyRef)),
      )
      .subscribe((state) => this.state.set(state));
  }

  refresh(): void {
    this.reloads.next();
  }

  retry(): void {
    if (this.canRetry()) this.refresh();
  }
}
