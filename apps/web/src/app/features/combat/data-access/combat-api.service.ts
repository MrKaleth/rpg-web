import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { AsyncSubject, map, type Observable, share } from 'rxjs';
import type { ActionRequest, CombatResponse } from '../models/combat.model';

const endpoint = '/api/combats';

function requireCombat(body: CombatResponse | null): CombatResponse {
  if (!body) throw new Error('Missing combat response');
  return body;
}

// Se comparte solo esta operación. Desuscribirse antes de recibir respuesta cancela la petición.
function once<T>(request: Observable<T>): Observable<T> {
  return request.pipe(
    share({
      connector: () => new AsyncSubject<T>(),
      resetOnComplete: false,
      resetOnError: false,
    }),
  );
}

@Injectable({ providedIn: 'root' })
export class CombatApiService {
  private readonly http = inject(HttpClient);

  createCombat(): Observable<CombatResponse> {
    return once(this.http.post<CombatResponse>(endpoint, {}).pipe(map(requireCombat)));
  }

  getActiveCombat(): Observable<CombatResponse | null> {
    return once(
      this.http
        .get<CombatResponse>(`${endpoint}/active`, { observe: 'response' })
        .pipe(map((response) => (response.status === 204 ? null : requireCombat(response.body)))),
    );
  }

  getCombatById(combatId: string): Observable<CombatResponse> {
    return once(this.http.get<CombatResponse>(`${endpoint}/${combatId}`).pipe(map(requireCombat)));
  }

  executeAction(
    combatId: string,
    { expectedVersion, action }: ActionRequest,
  ): Observable<CombatResponse> {
    const body: ActionRequest = {
      expectedVersion,
      action:
        action.type === 'END_TURN'
          ? { type: 'END_TURN' }
          : { type: 'USE_ABILITY', abilityId: action.abilityId, targetIds: [...action.targetIds] },
    };
    return once(
      this.http
        .post<CombatResponse>(`${endpoint}/${combatId}/actions`, body)
        .pipe(map(requireCombat)),
    );
  }
}
