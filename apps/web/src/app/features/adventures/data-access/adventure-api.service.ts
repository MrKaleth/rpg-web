import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, type Observable } from 'rxjs';
import { once } from '../../../shared/http/once';
import { isUuid } from '../../../shared/uuid';
import type {
  AdventureDto,
  AdventureRunResponseDto,
  EncounterResponseDto,
  ExperienceGrantDto,
  GrantedRewardsDto,
  RewardPreviewDto,
  RunDecision,
} from '../models/adventure.model';

const runs = '/api/adventure-runs';

function requireBody<T>(body: T | null): T {
  if (!body) throw new Error('Missing adventure response');
  return body;
}

export class InvalidRewardData extends Error {}

function amount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function validPreview(preview: RewardPreviewDto | null): boolean {
  return preview === null || (amount(preview?.gold) && amount(preview.xpPerCharacter));
}

function validGrant(grant: ExperienceGrantDto): boolean {
  return (
    typeof grant?.characterId === 'string' &&
    isUuid(grant.characterId) &&
    typeof grant.characterName === 'string' &&
    !!grant.characterName.trim() &&
    amount(grant.xp)
  );
}

// Solo se comprueba la forma del contrato. El servidor decide quién recibe cada importe.
function validReceipt(receipt: GrantedRewardsDto | null): boolean {
  if (receipt === null) return true;
  const entries = receipt?.experienceGrants;
  return (
    amount(receipt?.gold) &&
    typeof receipt.grantedAt === 'string' &&
    Number.isFinite(Date.parse(receipt.grantedAt)) &&
    Array.isArray(entries) &&
    entries.length > 0 &&
    entries.every(validGrant) &&
    new Set(entries.map((entry) => entry.characterId.toLowerCase())).size === entries.length
  );
}

function requireRun(body: AdventureRunResponseDto | null): AdventureRunResponseDto {
  const run = requireBody(body);
  if (!validPreview(run.rewardPreview) || !validReceipt(run.grantedRewards))
    throw new InvalidRewardData();
  return run;
}

function requireEncounter(body: EncounterResponseDto | null): EncounterResponseDto {
  const response = requireBody(body);
  requireRun(response.run);
  return response;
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
        .pipe(map((response) => (response.status === 204 ? null : requireRun(response.body)))),
    );
  }

  getById(runId: string): Observable<AdventureRunResponseDto> {
    return once(this.http.get<AdventureRunResponseDto>(runs + '/' + runId).pipe(map(requireRun)));
  }

  catalog(): Observable<AdventureDto[]> {
    return once(
      this.http.get<AdventureDto[]>('/api/adventures').pipe(
        map((catalog) => {
          if (
            !Array.isArray(catalog) ||
            !catalog.every((entry) => validPreview(entry?.rewardPreview))
          )
            throw new InvalidRewardData();
          return catalog;
        }),
      ),
    );
  }

  start(adventureId: string): Observable<EncounterResponseDto> {
    return once(
      this.http.post<EncounterResponseDto>(runs, { adventureId }).pipe(map(requireEncounter)),
    );
  }

  continue(runId: string, expected: RunDecision): Observable<EncounterResponseDto> {
    return once(
      this.http
        .post<EncounterResponseDto>(`${runs}/${runId}/continue`, decision(expected))
        .pipe(map(requireEncounter)),
    );
  }

  abandon(runId: string, expected: RunDecision): Observable<AdventureRunResponseDto> {
    return once(
      this.http
        .post<AdventureRunResponseDto>(`${runs}/${runId}/abandon`, decision(expected))
        .pipe(map(requireRun)),
    );
  }
}
