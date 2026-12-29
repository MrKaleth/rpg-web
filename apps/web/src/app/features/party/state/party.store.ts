import { computed, DestroyRef, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { Subscription } from 'rxjs';
import { classifyError } from '../../../shared/http/request-error';
import { PartyApiService } from '../data-access/party-api.service';
import type { Party } from '../models/party.model';

export type PartyError =
  | 'DEV_USER_NOT_FOUND'
  | 'PARTY_NOT_FOUND'
  | 'DEV_ACCESS_DISABLED'
  | 'DATABASE_UNAVAILABLE'
  | 'UNAVAILABLE';

function partyError(error: unknown): PartyError {
  const { status, code } = classifyError(error);
  if (status === 404 && (code === 'DEV_USER_NOT_FOUND' || code === 'PARTY_NOT_FOUND')) {
    return code;
  }
  if (status === 403 && code === 'DEV_ACCESS_DISABLED') return code;
  if (status === 503 && code === 'DATABASE_UNAVAILABLE') return code;
  return 'UNAVAILABLE';
}

interface PartyState {
  party: Party | null;
  loading: boolean;
  error: PartyError | null;
}

@Injectable()
export class PartyStore {
  private readonly api = inject(PartyApiService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly state = signal<PartyState>({ party: null, loading: false, error: null });
  private pending?: Subscription;

  readonly party = computed(() => this.state().party);
  readonly loading = computed(() => this.state().loading);
  readonly error = computed(() => this.state().error);
  readonly activeCharacters = computed(
    () => this.party()?.characters.filter((character) => character.partySlot !== null) ?? [],
  );
  readonly reserveCharacters = computed(
    () => this.party()?.characters.filter((character) => character.partySlot === null) ?? [],
  );

  loadParty(): void {
    if (!this.loading()) this.refresh();
  }

  refresh(): void {
    // Una página restaurada puede conservar una lectura anterior a la última aventura.
    this.pending?.unsubscribe();
    this.state.set({ party: null, loading: true, error: null });
    this.pending = this.api
      .getParty()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (party) => this.state.set({ party, loading: false, error: null }),
        error: (error: unknown) =>
          this.state.set({ party: null, loading: false, error: partyError(error) }),
      });
  }

  retry(): void {
    this.loadParty();
  }
}
