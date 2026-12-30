import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Observable, Subject } from 'rxjs';
import { vi } from 'vitest';
import { CampaignApiService } from '../data-access/campaign-api.service';
import type { CampaignDetail, DecisionReceipt } from '../models/campaign.model';
import {
  alarmFixture,
  checkpointFixture,
  detailFixture,
  historicalFixture,
  inactiveFixture,
  infirmaryFixture,
  receiptFixture,
  rescueFixture,
} from '../testing/campaign.fixture';
import { CampaignDetailStore } from './campaign-detail.store';
import { decisionSlot, reserveDecision } from './pending-decision';

const id = detailFixture.campaignRunId;
const b = alarmFixture.campaignRunId;
const key = decisionSlot(id);
const base = '/api/campaign-runs/';
const aid = 'aid-wounded';
const payload = { expectedVersion: 3, choiceId: aid };
const saved = () => sessionStorage.getItem(key);

function reject(req: TestRequest, status: number, code: string) {
  req.flush({ code, message: 'private' }, { status, statusText: 'Error' });
}

describe('CampaignDetailStore', () => {
  let store: CampaignDetailStore;
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [CampaignDetailStore, provideHttpClient(), provideHttpClientTesting()],
    });
    store = TestBed.inject(CampaignDetailStore);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    sessionStorage.removeItem(key);
    sessionStorage.removeItem(decisionSlot(b));
    http.verify();
  });

  function get(run = id) {
    return http.expectOne({ method: 'GET', url: base + run });
  }
  function post() {
    return http.expectOne({ method: 'POST', url: base + id + '/decisions' });
  }
  function open(run: CampaignDetail = rescueFixture) {
    store.open(run.campaignRunId);
    expect(store.phase()).toBe('loading');
    get(run.campaignRunId).flush(run);
  }
  function choose() {
    store.choose(store.generation(), 3, aid);
  }
  function lose() {
    choose();
    const sent = post();
    const raw = saved();
    expect(raw).not.toBeNull();
    sent.error(new ProgressEvent('error'));
    expect(store.phase()).toBe('uncertain');
    expect(saved()).toBe(raw);
    return sent.request;
  }

  it.each([
    [historicalFixture, 'historical'],
    [checkpointFixture, 'checkpoint'],
    [inactiveFixture, 'inactive'],
  ] as const)('blocks all decisions in a passive detail (%#)', (run, phase) => {
    open(run);
    expect(store.phase()).toBe(phase);
    expect(store.canChoose()).toBe(false);
    store.choose(store.generation(), run.version, aid);
    store.retryPending();
    expect(saved()).toBeNull();
  });

  it('requires the originating generation, version, enabled choice, active scene and current hero', () => {
    store.open(id);
    choose();
    get().flush(rescueFixture);
    expect(store.phase()).toBe('ready');
    const generation = store.generation();
    store.choose(generation - 1, 3, aid);
    store.choose(generation, 2, aid);
    store.choose(generation, 3, 'hear-lookouts');
    store.choose(generation, 3, 'unknown-choice');
    expect(saved()).toBeNull();
    store.refresh();
    choose();
    store.refresh();
    get().flush({ ...rescueFixture, version: 2147483647 });
    expect(store.canChoose()).toBe(false);
    store.choose(generation, 2147483647, aid);
  });

  it('locks synchronously and accepts one receipt then only the authoritative GET', () => {
    open();
    const generate = vi.spyOn(crypto, 'randomUUID');
    choose();
    choose();
    store.retryPending();
    store.refresh();
    store.discardPending();
    expect(store.phase()).toBe('submitting');
    expect(store.recovery()).toBeNull();
    const req = post();
    const requestKey = req.request.headers.get('Idempotency-Key');
    expect(JSON.parse(saved()!)).toEqual({
      formatVersion: 1,
      campaignRunId: id,
      requestKey,
      payload,
    });
    expect(generate).toHaveBeenCalledOnce();
    req.flush(receiptFixture);
    expect(saved()).toBeNull();
    expect(store.phase()).toBe('syncing');
    expect(store.run()).toEqual(rescueFixture);
    choose();
    store.refresh();
    store.retryPending();
    get().flush(infirmaryFixture);
    expect(store.run()).toEqual(infirmaryFixture);
    expect(store.phase()).toBe('ready');
    choose();
  });

  it('suppresses POST when storage cannot be read back exactly', () => {
    open();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {});
    choose();
    expect(store.phase()).toBe('error');
    expect(store.recovery()).toBe('unavailable');
    expect(store.canChoose()).toBe(false);
    store.retry();
    get().flush(rescueFixture);
    expect(store.canChoose()).toBe(true);
  });

  it('does not replace another intention that appeared after opening the scene', () => {
    open();
    const other = reserveDecision(id, { ...payload, choiceId: 'hear-ferrywoman' });
    const original = saved();
    choose();
    expect(saved()).toBe(original);
    expect(other).not.toBeNull();
    expect(store.canChoose()).toBe(false);
    store.retry();
    get().flush(rescueFixture);
    expect(store.recovery()).toBe('pending');
  });

  it('requires a new read after discarding a corrupt record and protects changed entries', () => {
    sessionStorage.setItem(key, 'broken');
    open();
    expect(store.recovery()).toBe('corrupt');
    store.retryPending();
    choose();
    sessionStorage.setItem(key, 'new');
    store.discardPending();
    expect(saved()).toBe('new');
    store.retry();
    get().flush(rescueFixture);
    store.discardPending();
    expect(saved()).toBeNull();
    expect(store.canChoose()).toBe(false);
    get().flush(rescueFixture);
    expect(store.canChoose()).toBe(true);
  });

  it.each([infirmaryFixture, checkpointFixture])(
    'keeps K1 across an advanced GET, even at v$version',
    (run) => {
      open();
      const request = lose();
      store.refresh();
      get().flush(run);
      expect(store.run()).toEqual(run);
      expect(store.canChoose()).toBe(false);
      expect(store.canReplay()).toBe(true);
      store.retryPending();
      store.retryPending();
      const retry = post();
      expect(retry.request.body).toEqual(payload);
      expect(retry.request.headers.get('Idempotency-Key')).toBe(
        request.headers.get('Idempotency-Key'),
      );
      retry.flush(receiptFixture);
      expect(saved()).toBeNull();
      expect(store.run()).toEqual(run);
      if (run.version === 5) {
        get().flush(infirmaryFixture);
        expect(store.run()).toEqual(checkpointFixture);
      }
      get().flush(run);
      expect(store.recap()).toHaveLength(2);
      expect(store.phase()).toBe(run.version === 5 ? 'checkpoint' : 'ready');
    },
  );

  it('retries one stale GET at most and never regresses a confirmed receipt floor', () => {
    open();
    choose();
    post().flush(receiptFixture);
    get().flush(rescueFixture);
    get().flush(rescueFixture);
    expect(store.phase()).toBe('error');
    expect(store.run()).toEqual(rescueFixture);
    expect(saved()).toBeNull();
    http.expectNone(() => true);
    store.retry();
    get().flush(infirmaryFixture);
    expect(store.run()?.version).toBe(4);
  });

  it('retries GET only after the receipt has been confirmed', () => {
    open();
    choose();
    post().flush(receiptFixture);
    get().error(new ProgressEvent('error'));
    expect(store.error()).toContain('Tu elección se guardó');
    expect(store.canReplay()).toBe(false);
    expect(saved()).toBeNull();
    store.retryPending();
    choose();
    store.retry();
    store.retry();
    get().flush(infirmaryFixture);
    expect(store.phase()).toBe('ready');
  });

  it('preserves a known commit through failed cleanup, GET and explicit cleanup', () => {
    open();
    choose();
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => {
      throw new Error();
    });
    post().flush(receiptFixture);
    get().flush(infirmaryFixture);
    expect(store.notice()).toContain('se guardó');
    expect(store.recovery()).toBe('cleanup');
    expect(store.canReplay()).toBe(false);
    expect(store.canChoose()).toBe(false);
    store.retryPending();
    store.discardPending();
    store.refresh();
    get().flush(infirmaryFixture);
    expect(store.recovery()).toBe('cleanup');
    store.retryCleanup();
    get().flush(infirmaryFixture);
    expect(saved()).toBeNull();
    store.choose(store.generation(), 4, 'secure-after-aid');
    const next = post();
    expect(next.request.body).toEqual({ expectedVersion: 4, choiceId: 'secure-after-aid' });
    next.flush({
      ...receiptFixture,
      choiceId: 'secure-after-aid',
      versionBefore: 4,
      versionAfter: 5,
    });
    get().flush(checkpointFixture);
    expect(store.phase()).toBe('checkpoint');
  });

  function replace(samePayload = true) {
    const next = {
      ...JSON.parse(saved()!),
      requestKey: crypto.randomUUID(),
      payload: samePayload ? payload : { ...payload, choiceId: 'hear-ferrywoman' },
    };
    sessionStorage.setItem(key, JSON.stringify(next));
    return next;
  }

  it.each([
    [200, '', true],
    [200, '', false],
    [409, 'CAMPAIGN_VERSION_CONFLICT', true],
    [409, 'IDEMPOTENCY_KEY_REUSED', false],
    [409, 'CAMPAIGN_NOT_ACTIVE', true],
    [409, 'NARRATIVE_NOT_AVAILABLE', true],
    [422, 'CHOICE_NOT_AVAILABLE', false],
  ] as const)(
    'recognizes K2 immediately after K1 resolves (%i %s, same payload %s)',
    (status, code, same) => {
      open();
      choose();
      const next = replace(same);
      if (status === 200) post().flush(receiptFixture);
      else reject(post(), status, code);
      expect(store.phase()).toBe('syncing');
      expect(store.recovery()).toBe('pending');
      expect(store.notice()).toBeNull();
      store.retryPending();
      store.retryCleanup();
      store.discardPending();
      if (status === 200) get().flush(rescueFixture);
      get().flush(infirmaryFixture);
      expect(store.run()?.version).toBe(4);
      expect(saved()).toBe(JSON.stringify(next));
      expect(store.canChoose()).toBe(false);
      expect(store.canReplay()).toBe(true);
      expect(store.phase()).toBe('uncertain');
      http.expectNone(() => true);
      store.retryPending();
      const replay = post();
      expect(replay.request.headers.get('Idempotency-Key')).toBe(next.requestKey);
      expect(replay.request.body).toEqual(next.payload);
      replay.error(new ProgressEvent('error'));
    },
  );

  it.each(['cleanup', 'replay', 'discard'])(
    'reevaluates K2 at explicit %s without sending it',
    (action) => {
      open();
      if (action === 'cleanup') {
        choose();
        vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => {});
        post().flush(receiptFixture);
        get().flush(infirmaryFixture);
        expect(store.recovery()).toBe('cleanup');
      } else lose();
      const next = replace(false);
      if (action === 'cleanup') store.retryCleanup();
      else if (action === 'replay') store.retryPending();
      else store.discardPending();
      expect(store.recovery()).toBe('pending');
      expect(store.canReplay()).toBe(false);
      get().flush(infirmaryFixture);
      expect(store.canReplay()).toBe(true);
      expect(saved()).toBe(JSON.stringify(next));
      expect(store.notice()).toBeNull();
    },
  );

  it.each(['absent', 'corrupt'])('handles a %s slot when K1 succeeds', (slot) => {
    open();
    choose();
    if (slot === 'absent') sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, '{');
    post().flush(receiptFixture);
    get().flush(infirmaryFixture);
    expect(store.notice()).toBeNull();
    expect(store.canReplay()).toBe(false);
    expect(store.canChoose()).toBe(slot === 'absent');
    expect(store.recovery()).toBe(slot === 'absent' ? null : 'corrupt');
    expect(saved()).toBe(slot === 'absent' ? null : '{');
    store.retryPending();
  });

  it.each([true, false])(
    'rechecks storage after an unverifiable removal (still present: %s)',
    (present) => {
      open();
      choose();
      const raw = saved();
      const remove = Storage.prototype.removeItem;
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => {
        if (!present) remove.call(sessionStorage, key);
        vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
          throw new Error();
        });
      });
      post().flush(receiptFixture);
      get().flush(infirmaryFixture);
      expect(store.recovery()).toBe('unavailable');
      expect(store.canChoose()).toBe(false);
      store.retryPending();
      store.refresh();
      get().flush(infirmaryFixture);
      expect(store.recovery()).toBe(present ? 'cleanup' : null);
      expect(store.canReplay()).toBe(false);
      expect(saved()).toBe(present ? raw : null);
      if (present) {
        store.retryCleanup();
        get().flush(infirmaryFixture);
        expect(saved()).toBeNull();
      }
    },
  );

  it.each([false, true])(
    'times out after a receipt without resetting the floor or polling (stale: %s)',
    (stale) => {
      open();
      vi.useFakeTimers();
      const generate = vi.spyOn(crypto, 'randomUUID');
      choose();
      post().flush(receiptFixture);
      if (stale) get().flush(rescueFixture);
      const held = get();
      vi.advanceTimersByTime(14999);
      expect(store.phase()).toBe('syncing');
      vi.advanceTimersByTime(1);
      expect(store.phase()).toBe('error');
      expect(store.error()).toBe('Tu elección se guardó. No se pudo cargar la escena.');
      expect(held.cancelled).toBe(true);
      expect(() => held.flush(infirmaryFixture)).toThrow();
      expect(saved()).toBeNull();
      store.retryPending();
      choose();
      vi.advanceTimersByTime(60000);
      http.expectNone(() => true);
      store.retry();
      get().flush(rescueFixture);
      expect(store.phase()).toBe('syncing');
      get().flush(infirmaryFixture);
      expect(store.phase()).toBe('ready');
      expect(generate).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it.each(['restore', 'manual'])('keeps K1 on a %s read timeout', (mode) => {
    open();
    lose();
    const raw = saved();
    vi.useFakeTimers();
    if (mode === 'restore') store.restore();
    else store.refresh();
    const held = get();
    vi.advanceTimersByTime(15000);
    expect(store.phase()).toBe('error');
    expect(store.canReplay()).toBe(false);
    expect(held.cancelled).toBe(true);
    expect(saved()).toBe(raw);
    store.retry();
    get().flush(infirmaryFixture);
    expect(store.canReplay()).toBe(true);
    expect(saved()).toBe(raw);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels the timer on navigation and destruction', () => {
    vi.useFakeTimers();
    store.open(id);
    const first = get();
    store.open(b);
    expect(first.cancelled).toBe(true);
    const second = get(b);
    expect(vi.getTimerCount()).toBe(1);
    TestBed.resetTestingModule();
    expect(second.cancelled).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    [404, 'CAMPAIGN_NOT_FOUND'],
    [409, 'CAMPAIGN_CONTENT_CHANGED'],
    [422, 'CLASS_NOT_AVAILABLE'],
  ] as const)('keeps an incompatible decision rejection %i %s uncertain', (status, code) => {
    open();
    choose();
    const raw = saved();
    reject(post(), status, code);
    expect(saved()).toBe(raw);
    expect(store.phase()).toBe('uncertain');
    expect(store.canReplay()).toBe(true);
    expect(store.run()).toEqual(rescueFixture);
    expect(store.error()).toBeNull();
  });

  const rejections = [
    [400, 'INVALID_IDEMPOTENCY_KEY'],
    [400, 'INVALID_REQUEST'],
    [400, 'INVALID_CAMPAIGN_RUN_ID'],
    [403, 'DEV_ACCESS_DISABLED'],
    [404, 'CAMPAIGN_RUN_NOT_FOUND'],
    [404, 'DEV_USER_NOT_FOUND'],
  ] as const;
  it.each(rejections)('keeps K2 isolated after a first %i %s', (status, code) => {
    open();
    choose();
    const next = replace();
    reject(post(), status, code);
    expect(store.phase()).toBe('error');
    expect(store.canReplay()).toBe(false);
    expect(store.canChoose()).toBe(false);
    expect(store.notice()).toBeNull();
    expect(store.recovery()).toBe(status === 400 ? 'pending' : null);
    if (status !== 400) {
      expect(store.run()).toBeNull();
      store.discardPending();
    }
    store.retryPending();
    store.retryCleanup();
    expect(saved()).toBe(JSON.stringify(next));
    store.restore();
    get().flush(infirmaryFixture);
    expect(store.canReplay()).toBe(true);
    expect(saved()).toBe(JSON.stringify(next));
  });

  it.each(rejections)(
    'removes a first contractual rejection %i %s before reopening',
    (status, code) => {
      open();
      choose();
      reject(post(), status, code);
      expect(store.phase()).toBe('error');
      expect(saved()).toBeNull();
      expect(store.error()).not.toContain('private');
      if (status !== 400) expect(store.run()).toBeNull();
      store.restore();
      get().flush(rescueFixture);
      expect(store.phase()).toBe('ready');
    },
  );
  it.each(rejections)('isolates K1 on a replay rejected with %i %s', (status, code) => {
    open();
    lose();
    const raw = saved();
    store.retryPending();
    reject(post(), status, code);
    expect(saved()).toBe(raw);
    expect(store.phase()).toBe('error');
    expect(store.canChoose()).toBe(false);
    if (status !== 400) expect(store.run()).toBeNull();
    store.discardPending();
    expect(saved()).toBeNull();
    get().flush(rescueFixture);
  });

  it.each([
    [409, 'IDEMPOTENCY_KEY_REUSED'],
    [409, 'CAMPAIGN_VERSION_CONFLICT'],
    [409, 'NARRATIVE_NOT_AVAILABLE'],
    [409, 'CAMPAIGN_NOT_ACTIVE'],
    [422, 'CHOICE_NOT_AVAILABLE'],
  ] as const)('syncs after %i %s without claiming early success', (status, code) => {
    open();
    choose();
    reject(post(), status, code);
    expect(store.phase()).toBe('syncing');
    expect(store.notice()).toBeTruthy();
    expect(store.notice()).not.toContain('Hemos actualizado');
    expect(saved()).toBeNull();
    get().error(new ProgressEvent('error'));
    expect(store.notice()).not.toContain('Hemos actualizado');
    store.retry();
    get().flush(infirmaryFixture);
    expect(store.phase()).toBe('ready');
    expect(store.notice()).toContain('Hemos actualizado');
  });

  it.each([
    [400, '<html>'],
    [403, {}],
    [404, { code: 'CAMPAIGN_RUN_NOT_FOUND' }],
    [408, null],
    [502, ''],
    [503, { code: 'DATABASE_UNAVAILABLE', message: 'private' }],
  ] as const)('keeps uncertain writes across technical and proxy failures (%#)', (status, body) => {
    open();
    choose();
    const raw = saved();
    post().flush(body, { status, statusText: 'Error' });
    expect(store.phase()).toBe('uncertain');
    expect(saved()).toBe(raw);
    expect(store.error()).toBeNull();
    window.dispatchEvent(new Event('online'));
  });

  it('blocks on inconsistency until a user initiates a fresh read', () => {
    open();
    choose();
    reject(post(), 500, 'CAMPAIGN_STATE_INCONSISTENT');
    expect(store.canReplay()).toBe(false);
    expect(saved()).not.toBeNull();
    expect(store.phase()).toBe('error');
    store.retryPending();
    store.retry();
    get().flush(infirmaryFixture);
    expect(store.phase()).toBe('uncertain');
  });

  it('retains the intention after an invalid success and rejects an incorrect detail ID without retrying', () => {
    open();
    choose();
    const raw = saved();
    post().flush({ ...receiptFixture, campaignRunId: b });
    expect(store.phase()).toBe('uncertain');
    expect(saved()).toBe(raw);
    store.refresh();
    get().flush(alarmFixture);
    expect(store.phase()).toBe('error');
    expect(store.run()).toEqual(rescueFixture);
  });

  it('resets the floor and the generation on A v5 → B v0 → A, keeping records separate', () => {
    reserveDecision(id, payload);
    open(checkpointFixture);
    const generation = store.generation();
    store.open(b);
    expect(store.run()).toBeNull();
    expect(store.recovery()).toBeNull();
    get(b).flush({ ...detailFixture, campaignRunId: b });
    expect(store.run()?.version).toBe(0);
    store.open(id);
    get().flush(checkpointFixture);
    expect(store.canReplay()).toBe(true);
    expect(store.generation()).not.toBe(generation);
  });

  it('cancels the preceding GET and preserves the floor on BFCache restore', () => {
    open(checkpointFixture);
    store.refresh();
    const old = get();
    store.restore();
    expect(old.cancelled).toBe(true);
    get().flush(infirmaryFixture);
    expect(store.run()).toBeNull();
    get().flush(checkpointFixture);
    expect(store.phase()).toBe('checkpoint');
  });

  it('cancels transport on destruction without removing the record', () => {
    open();
    choose();
    const sent = post(),
      raw = saved();
    TestBed.resetTestingModule();
    expect(sent.cancelled).toBe(true);
    expect(saved()).toBe(raw);
  });

  it.each(['same key', 'new key'])(
    'invalidates captured callbacks even after A → B → A and another attempt (%s)',
    (variant) => {
      open();
      const late = new Subject<DecisionReceipt>();
      const api = TestBed.inject(CampaignApiService);
      vi.spyOn(api, 'decide').mockReturnValueOnce(late);
      const subscribe = vi.spyOn(Observable.prototype, 'subscribe');
      choose();
      // Conservar los callbacks del consumidor permite invocarlos incluso tras unsubscribe.
      const calls: unknown[] = subscribe.mock.calls.map(([arg]) => arg);
      const observer = calls.find(
        (arg) =>
          arg &&
          typeof arg === 'object' &&
          Object.hasOwn(arg, 'next') &&
          Object.hasOwn(arg, 'error'),
      );
      subscribe.mockRestore();
      if (
        !observer ||
        typeof observer !== 'object' ||
        !('next' in observer) ||
        typeof observer.next !== 'function' ||
        !('error' in observer) ||
        typeof observer.error !== 'function'
      )
        throw new Error('Missing observer');
      const original = saved();
      store.open(b);
      expect(late.observed).toBe(false);
      get(b).flush(alarmFixture);
      store.open(id);
      get().flush(rescueFixture);
      expect(store.canReplay()).toBe(true);
      if (variant === 'new key') {
        store.discardPending();
        get().flush(rescueFixture);
        choose();
        expect(saved()).not.toBe(original);
      } else {
        store.retryPending();
        expect(saved()).toBe(original);
      }
      const second = post(),
        current = saved();
      observer.next(receiptFixture);
      observer.error(new Error('late'));
      late.complete();
      expect(saved()).toBe(current);
      expect(store.phase()).toBe('submitting');
      expect(store.run()).toEqual(rescueFixture);
      reject(second, 500, 'CAMPAIGN_STATE_INCONSISTENT');
      const failure = store.error();
      observer.next(receiptFixture);
      late.complete();
      expect(store.error()).toBe(failure);
      expect(saved()).toBe(current);
      expect(store.phase()).toBe('error');
    },
  );
});
