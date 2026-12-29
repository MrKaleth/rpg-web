import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, type Observable } from 'rxjs';
import { once } from '../../../shared/http/once';
import type {
  AdventureDto,
  AdventureRunResponseDto,
  EncounterResponseDto,
  RunDecision,
} from '../models/adventure.model';

const runs = '/api/adventure-runs';

function requireBody<T>(body: T | null): T {
  if (!body) throw new Error('Missing adventure response');
  return body;
}

function decision({ expectedLastCombatId, expectedCombatVersion }: RunDecision): RunDecision {
  return { expectedLastCombatId, expectedCombatVersion };
}

@Injectable({ providedIn: 'root' })
export class AdventureApiService {
  private readonly http = inject(HttpClient);

  active(): Observable<AdventureRunResponseDto | null> {
    return once(
      this.http
        .get<AdventureRunResponseDto>(runs + '/active', { observe: 'response' })
        .pipe(map((response) => (response.status === 204 ? null : requireBody(response.body)))),
    );
  }

  getById(runId: string): Observable<AdventureRunResponseDto> {
    return once(this.http.get<AdventureRunResponseDto>(runs + '/' + runId).pipe(map(requireBody)));
  }

  catalog(): Observable<AdventureDto[]> {
    return once(this.http.get<AdventureDto[]>('/api/adventures').pipe(map(requireBody)));
  }

  start(adventureId: string): Observable<EncounterResponseDto> {
    return once(this.http.post<EncounterResponseDto>(runs, { adventureId }).pipe(map(requireBody)));
  }

  continue(runId: string, expected: RunDecision): Observable<EncounterResponseDto> {
    return once(
      this.http
        .post<EncounterResponseDto>(`${runs}/${runId}/continue`, decision(expected))
        .pipe(map(requireBody)),
    );
  }

  abandon(runId: string, expected: RunDecision): Observable<AdventureRunResponseDto> {
    return once(
      this.http
        .post<AdventureRunResponseDto>(`${runs}/${runId}/abandon`, decision(expected))
        .pipe(map(requireBody)),
    );
  }
}
