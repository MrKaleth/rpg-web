import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, throwError, timeout, type Observable } from 'rxjs';
import { once } from '../../../shared/http/once';
import { isUuid } from '../../../shared/uuid';
import {
  hasFields,
  validDecisionPayload,
  type Campaign,
  type CampaignDetail,
  type CampaignSummary,
  type CreateCampaignRequest,
  type CreatedCampaign,
  type DecisionPayload,
  type DecisionReceipt,
} from '../models/campaign.model';
import {
  CampaignContractError,
  canonicalId,
  validCatalog,
  validDetail,
  validList,
  validReceipt,
} from './campaign-response';

const runs = '/api/campaign-runs';
const requestTimeoutMs = 15000;

@Injectable({ providedIn: 'root' })
export class CampaignApiService {
  private readonly http = inject(HttpClient);

  private read<T>(url: string, valid: (body: T) => boolean): Observable<T> {
    return once(
      this.http.get<T>(url, { cache: 'no-store', observe: 'response' }).pipe(
        timeout({ first: requestTimeoutMs }),
        map(({ status, body }) => {
          if (status !== 200 || body === null || !valid(body)) throw new CampaignContractError();
          return body;
        }),
      ),
    );
  }

  catalog(): Observable<readonly Campaign[]> {
    return this.read('/api/campaigns', validCatalog);
  }

  list(): Observable<readonly CampaignSummary[]> {
    return this.read(runs, validList);
  }

  detail(id: string): Observable<CampaignDetail> {
    const runId = id.toLowerCase();
    if (!canonicalId(runId)) return throwError(() => new CampaignContractError());
    return this.read<CampaignDetail>(runs + '/' + runId, (run) => validDetail(run, runId));
  }

  create(payload: CreateCampaignRequest, key: string): Observable<CreatedCampaign> {
    return once(
      this.http
        .post<CreatedCampaign>(runs, payload, {
          headers: { 'Idempotency-Key': key },
          observe: 'response',
          timeout: requestTimeoutMs,
        })
        .pipe(
          map(({ status, body, headers }) => {
            if (
              (status !== 201 && status !== 200) ||
              !hasFields(body, 'campaignRunId') ||
              !canonicalId(body.campaignRunId) ||
              headers.get('Location') !== runs + '/' + body.campaignRunId
            ) {
              throw new CampaignContractError();
            }
            return body;
          }),
        ),
    );
  }

  decide(id: string, payload: DecisionPayload, key: string): Observable<DecisionReceipt> {
    const runId = id.toLowerCase();
    if (!canonicalId(runId) || !validDecisionPayload(payload) || !isUuid(key)) {
      return throwError(() => new CampaignContractError());
    }
    return once(
      this.http
        .post<DecisionReceipt>(runs + '/' + runId + '/decisions', payload, {
          headers: { 'Idempotency-Key': key },
          cache: 'no-store',
          observe: 'response',
          timeout: requestTimeoutMs,
        })
        .pipe(
          map(({ status, body }) => {
            if (status !== 200 || !validReceipt(body, runId, payload))
              throw new CampaignContractError();
            return body;
          }),
        ),
    );
  }
}
