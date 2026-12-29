import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import type { Observable } from 'rxjs';
import type { Party } from '../models/party.model';

@Injectable({ providedIn: 'root' })
export class PartyApiService {
  private readonly http = inject(HttpClient);

  getParty(): Observable<Party> {
    return this.http.get<Party>('/api/party');
  }
}
