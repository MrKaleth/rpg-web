import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, type Observable } from 'rxjs';
import { once } from '../../../shared/http/once';
import { isUuid } from '../../../shared/uuid';
import { validCharacter } from '../../party/data-access/party-api.service';
import {
  isClassId,
  type Campaign,
  type CampaignDetail,
  type CampaignSummary,
  type CreateCampaignRequest,
  type CreatedCampaign,
} from '../models/campaign.model';

const runs = '/api/campaign-runs';

function validHeader(run: CampaignSummary | CampaignDetail): boolean {
  return (
    !!run &&
    isUuid(run.campaignRunId) &&
    !!run.title?.trim() &&
    ['ACTIVE', 'SUCCESSION_PENDING', 'ENDED'].includes(run.status) &&
    Number.isFinite(Date.parse(run.createdAt))
  );
}

function validCampaign(campaign: Campaign): boolean {
  return (
    !!campaign?.campaignId &&
    !!campaign.contentVersion &&
    !!campaign.title &&
    Array.isArray(campaign.classes) &&
    campaign.classes.length > 0 &&
    campaign.classes.every(
      (c) => isClassId(c?.classId) && !!c.name && !!c.attributes && !!c.resourceLimits,
    )
  );
}

@Injectable({ providedIn: 'root' })
export class CampaignApiService {
  private readonly http = inject(HttpClient);

  catalog(): Observable<readonly Campaign[]> {
    return once(
      this.http.get<Campaign[]>('/api/campaigns', { cache: 'no-store' }).pipe(
        map((items) => {
          if (!Array.isArray(items) || !items.every(validCampaign))
            throw new Error('Invalid campaign catalog');
          return items;
        }),
      ),
    );
  }

  list(): Observable<readonly CampaignSummary[]> {
    return once(
      this.http.get<CampaignSummary[]>(runs, { cache: 'no-store' }).pipe(
        map((items) => {
          if (!Array.isArray(items) || !items.every(validHeader))
            throw new Error('Invalid campaign list');
          return items;
        }),
      ),
    );
  }

  detail(id: string): Observable<CampaignDetail> {
    return once(
      this.http
        .get<CampaignDetail>(runs + '/' + encodeURIComponent(id), { cache: 'no-store' })
        .pipe(
          map((run) => {
            if (
              !validHeader(run) ||
              run.campaignRunId !== id.toLowerCase() ||
              !Array.isArray(run.party?.characters) ||
              !run.party.characters.every(validCharacter)
            ) {
              throw new Error('Invalid campaign detail');
            }
            return run;
          }),
        ),
    );
  }

  create(payload: CreateCampaignRequest, key: string): Observable<CreatedCampaign> {
    return once(
      this.http
        .post<CreatedCampaign>(runs, payload, {
          headers: { 'Idempotency-Key': key },
          observe: 'response',
          timeout: 15000,
        })
        .pipe(
          map(({ status, body }) => {
            if ((status !== 201 && status !== 200) || !body || !isUuid(body.campaignRunId)) {
              throw new Error('Unconfirmed campaign creation');
            }
            return body;
          }),
        ),
    );
  }
}
