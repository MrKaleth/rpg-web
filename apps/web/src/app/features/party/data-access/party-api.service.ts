import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, type Observable } from 'rxjs';
import { once } from '../../../shared/http/once';
import type { Party } from '../models/party.model';

function validBalance(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function requireBalances(party: Party | null): Party {
  if (
    !party ||
    !validBalance(party.gold) ||
    !Array.isArray(party.characters) ||
    !party.characters.every((character) => character && validBalance(character.experience))
  ) {
    throw new Error('Invalid party balances');
  }
  return party;
}

@Injectable({ providedIn: 'root' })
export class PartyApiService {
  private readonly http = inject(HttpClient);

  getParty(): Observable<Party> {
    return once(this.http.get<Party | null>('/api/party').pipe(map(requireBalances)));
  }
}
