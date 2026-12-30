import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { createEnvironmentInjector, EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { isUuid } from '../../../shared/uuid';
import { CampaignApiService } from '../data-access/campaign-api.service';
import {
  campaignFixture,
  detailFixture,
  historicalCampaignFixture,
  historicalFixture,
} from '../testing/campaign.fixture';
import { CampaignCreationStore } from './campaign-creation.store';
import { pendingSlot, readPending } from './pending-creation';

const catalog = '/api/campaigns';
const runs = '/api/campaign-runs';
const payload = {
  campaignId: 'last-bell',
  contentVersion: '1.1.0',
  protagonist: { classId: 'wizard', name: 'María Sol' },
};
const { campaignRunId } = detailFixture;
const location = (id: string) => ({ Location: runs + '/' + id });
const codes: Record<number, string> = {
  400: 'INVALID_REQUEST',
  403: 'DEV_ACCESS_DISABLED',
  404: 'CAMPAIGN_NOT_FOUND',
  409: 'IDEMPOTENCY_KEY_REUSED',
  422: 'CLASS_NOT_AVAILABLE',
  500: 'CAMPAIGN_STATE_INCONSISTENT',
  503: 'DATABASE_UNAVAILABLE',
};
const keyOf = (request: TestRequest) => request.request.headers.get('Idempotency-Key');
const fail = (request: TestRequest, status: number, code = codes[status]) =>
  request.flush({ code, message: 'Hidden details' }, { status, statusText: 'Failure' });
const restore = (persisted: boolean) =>
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted }));

describe('CampaignCreationStore', () => {
  let page: EnvironmentInjector;
  let store: CampaignCreationStore;
  let http: HttpTestingController;
  let router: Router;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
  });

  afterEach(() => {
    if (!page.destroyed) page.destroy();
    vi.restoreAllMocks();
    sessionStorage.removeItem(pendingSlot);
    http.verify();
  });

  function enter() {
    page = createEnvironmentInjector([CampaignCreationStore], TestBed.inject(EnvironmentInjector));
    store = page.get(CampaignCreationStore);
  }

  function open(definition = campaignFixture) {
    enter();
    http.expectOne(catalog).flush([definition]);
  }

  function post() {
    return http.expectOne({ method: 'POST', url: runs });
  }

  function start(definition = campaignFixture) {
    open(definition);
    store.setClass('wizard');
    store.setName('  Mari\u0301a   Sol ');
    store.submit();
    return post();
  }

  function loseResponse() {
    const request = start();
    request.error(new ProgressEvent('error'));
    expect(store.phase()).toBe('uncertain');
    return keyOf(request);
  }

  it('initializes with one catalog read and only offers available classes', () => {
    enter();
    restore(false);
    expect(store.phase()).toBe('editing');
    expect(store.loading()).toBe(true);
    expect(store.name()).toBe('');
    expect(store.classId()).toBeNull();
    store.submit();
    http.expectOne(catalog).flush([campaignFixture]);
    expect(store.loading()).toBe(false);
    expect(store.classId()).toBe('fighter');
    store.setName('A');
    store.submit();
    expect(store.phase()).toBe('error');
    expect(store.error()).toBeTruthy();
    expect(readPending()).toBeNull();
    store.setName('Ana');
    store.setClass('wizard');
    store.reloadCatalog();
    http
      .expectOne(catalog)
      .flush([{ ...campaignFixture, classes: campaignFixture.classes.slice(0, 1) }]);
    store.setClass('cleric');
    expect(store.classId()).toBe('wizard');
    store.submit();
    expect(store.phase()).toBe('error');
    store.setClass('fighter');
    expect(store.phase()).toBe('editing');
    http.expectNone(runs);
  });

  it('recovers after catalog failure or empty results, cancelling stale reads', () => {
    enter();
    fail(http.expectOne(catalog), 503);
    expect(store.loading()).toBe(false);
    expect(store.catalogError()).toBeTruthy();
    store.reloadCatalog();
    http.expectOne(catalog).flush([]);
    expect(store.campaign()).toBeNull();
    expect(store.catalogError()).toBeTruthy();
    store.reloadCatalog();
    const stale = http.expectOne(catalog);
    store.reloadCatalog();
    expect(stale.cancelled).toBe(true);
    http.expectOne(catalog).flush([campaignFixture]);
    expect(store.campaign()).toEqual(campaignFixture);
    expect(store.catalogError()).toBeNull();
  });

  it('saves before posting, normalizes once and blocks repeat submit and changes in flight', () => {
    const api = TestBed.inject(CampaignApiService);
    const create = api.create.bind(api);
    let before: unknown;
    vi.spyOn(api, 'create').mockImplementation((body, key) => {
      before = readPending();
      return create(body, key);
    });
    const request = start();
    const key = keyOf(request);
    expect(isUuid(key ?? '')).toBe(true);
    expect(before).toStrictEqual({ version: 1, key, payload });
    expect(Object.isFrozen(request.request.body)).toBe(true);
    expect(request.request.body).toStrictEqual(payload);
    store.submit();
    store.submit();
    store.retryPending();
    store.discardPending();
    store.setName('Otra');
    store.setClass('fighter');
    expect(store.phase()).toBe('sending');
    expect(store.name()).toBe('María Sol');
    expect(store.classId()).toBe('wizard');
    http.expectNone(runs);
  });

  it.each([201, 200])('removes the pending request before replacing the form on %i', (status) => {
    let pendingAtNavigation: unknown;
    vi.mocked(router.navigate).mockImplementation(async () => {
      pendingAtNavigation = readPending();
      return true;
    });
    start().flush(
      { campaignRunId },
      { status, statusText: 'Confirmed', headers: location(campaignRunId) },
    );
    expect(pendingAtNavigation).toBeNull();
    expect(store.phase()).toBe('confirmed');
    expect(store.confirmedId()).toBe(campaignRunId);
    expect(router.navigate).toHaveBeenCalledExactlyOnceWith(['/campaigns', campaignRunId], {
      replaceUrl: true,
    });
    store.retryPending();
    store.submit();
    store.setName('Otra');
    expect(store.name()).toBe('María Sol');
    http.expectNone(runs);
  });

  it('keeps only the confirmed ID for reopening when navigation fails', async () => {
    vi.mocked(router.navigate).mockRejectedValueOnce(new Error('Navigation failed'));
    start().flush({ campaignRunId }, { headers: location(campaignRunId) });
    await vi.waitFor(() => expect(store.error()).toBeTruthy());
    expect(store.confirmedId()).toBe(campaignRunId);
    expect(readPending()).toBeNull();
    store.submit();
    store.retryPending();
    http.expectNone(runs);
  });

  it.each([400, 403, 404, 409, 422])('clears a definitive rejection on %i', (status) => {
    const request = start();
    fail(request, status);
    expect(store.phase()).toBe('error');
    expect(store.error()).toBeTruthy();
    expect(store.error()).not.toContain('Hidden details');
    expect(readPending()).toBeNull();
    store.retryPending();
    http.expectNone(runs);
    if (status !== 400) {
      store.submit();
      http.expectNone(runs);
      if (status === 403) {
        expect(store.campaign()).toBeNull();
        store.reloadCatalog();
      }
      http.expectOne(catalog).flush([campaignFixture]);
    }
    store.submit();
    expect(keyOf(post())).not.toBe(keyOf(request));
  });

  it.each([
    [400, 'INVALID_CAMPAIGN_RUN_ID'],
    [404, 'CAMPAIGN_RUN_NOT_FOUND'],
    [409, 'CAMPAIGN_VERSION_CONFLICT'],
    [409, 'CAMPAIGN_NOT_ACTIVE'],
    [409, 'NARRATIVE_NOT_AVAILABLE'],
    [422, 'CHOICE_NOT_AVAILABLE'],
  ] as const)('keeps the frozen creation on an unrelated %i %s', (status, code) => {
    const request = start();
    fail(request, status, code);
    expect(store.phase()).toBe('uncertain');
    expect(store.error()).not.toContain('Hidden details');
    expect(readPending()).toStrictEqual({ version: 1, key: keyOf(request), payload });
    store.submit();
    http.expectNone(() => true);
    store.retryPending();
    const retry = post();
    expect(keyOf(retry)).toBe(keyOf(request));
    expect(retry.request.body).toBe(request.request.body);
  });

  it.each([
    [403, 'DEV_ACCESS_DISABLED'],
    [404, 'DEV_USER_NOT_FOUND'],
  ] as const)('isolates an uncertain creation when replay loses access with %i', (status, code) => {
    const first = start(historicalCampaignFixture);
    first.error(new ProgressEvent('error'));
    store.retryPending();
    fail(post(), status, code);
    expect(store.campaign()).toBeNull();
    expect(store.catalogError()).toBeTruthy();
    expect(readPending()).toStrictEqual({
      version: 1,
      key: keyOf(first),
      payload: first.request.body,
    });
    store.retryPending();
    store.submit();
    http.expectNone(() => true);
    store.reloadCatalog();
    http.expectOne(catalog).flush([campaignFixture]);
    http.expectNone(runs);
    store.retryPending();
    const replay = post();
    expect(keyOf(replay)).toBe(keyOf(first));
    expect(replay.request.body).toStrictEqual(first.request.body);
  });

  it('keeps a replacement isolated on an access refusal of the first creation', () => {
    const first = start();
    const second = { version: 1, key: crypto.randomUUID(), payload };
    sessionStorage.setItem(pendingSlot, JSON.stringify(second));
    fail(first, 404, 'DEV_USER_NOT_FOUND');
    expect(store.catalogError()).toBeTruthy();
    store.retryPending();
    http.expectNone(() => true);
    expect(readPending()).toStrictEqual(second);
    store.reloadCatalog();
    http.expectOne(catalog).flush([campaignFixture]);
    store.retryPending();
    expect(keyOf(post())).toBe(second.key);
  });

  it('updates stale content only after a definitive conflict', () => {
    const first = start(historicalCampaignFixture);
    const key = keyOf(first);
    page.destroy();
    open();
    store.retryPending();
    const replay = post();
    expect(keyOf(replay)).toBe(key);
    expect(replay.request.body).toStrictEqual({ ...payload, contentVersion: '1.0.0' });
    fail(replay, 409, 'CAMPAIGN_CONTENT_CHANGED');
    expect(readPending()).toBeNull();
    expect(store.phase()).toBe('error');
    store.submit();
    http.expectNone(runs);
    http.expectOne(catalog).flush([campaignFixture]);
    store.submit();
    const second = post();
    expect(keyOf(second)).not.toBe(keyOf(first));
    expect(second.request.body).toEqual({ ...payload, contentVersion: '1.1.0' });
  });

  it('replays a confirmed historical creation without upgrading its frozen payload', () => {
    const first = start(historicalCampaignFixture);
    first.error(new ProgressEvent('error'));
    page.destroy();
    open();
    expect(store.campaign()?.contentVersion).toBe('1.1.0');
    expect(store.phase()).toBe('uncertain');
    http.expectNone(runs);
    store.retryPending();
    const replay = post();
    expect(keyOf(replay)).toBe(keyOf(first));
    expect(replay.request.body).toStrictEqual({ ...payload, contentVersion: '1.0.0' });
    const id = historicalFixture.campaignRunId;
    replay.flush({ campaignRunId: id }, { status: 200, statusText: 'OK', headers: location(id) });
    expect(readPending()).toBeNull();
    expect(router.navigate).toHaveBeenCalledExactlyOnceWith(['/campaigns', id], {
      replaceUrl: true,
    });
  });

  it('offers the updated classes after a refusal and requires an explicit valid choice', () => {
    fail(start(), 422);
    http
      .expectOne(catalog)
      .flush([{ ...campaignFixture, classes: campaignFixture.classes.slice(0, 1) }]);
    store.submit();
    http.expectNone(runs);
    store.setClass('fighter');
    store.submit();
    expect(post().request.body.protagonist.classId).toBe('fighter');
  });

  it('keeps the creation key for an unrecognized proxy error or missing Location', () => {
    const first = start();
    first.flush('<html>proxy</html>', { status: 404, statusText: 'Not found' });
    expect(store.phase()).toBe('uncertain');
    store.retryPending();
    const retry = post();
    expect(keyOf(retry)).toBe(keyOf(first));
    retry.flush({ campaignRunId });
    expect(store.phase()).toBe('uncertain');
    expect(readPending()).toEqual({ version: 1, key: keyOf(first), payload });
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it.each([408, 500, 503])(
    'only replays an uncertain %i explicitly, using the same body',
    (status) => {
      const request = start();
      fail(request, status);
      expect(store.phase()).toBe('uncertain');
      expect(store.error()).toBeTruthy();
      expect(readPending()).toEqual({ version: 1, key: keyOf(request), payload });
      store.submit();
      http.expectNone(runs);
      store.retryPending();
      store.retryPending();
      const retry = post();
      expect(keyOf(retry)).toBe(keyOf(request));
      expect(retry.request.body).toBe(request.request.body);
    },
  );

  it('restores a request across reload, list and Back without treating initialization as an edit', () => {
    const request = start();
    const key = keyOf(request);
    page.destroy();
    expect(request.cancelled).toBe(true);
    enter();
    expect(store.phase()).toBe('uncertain');
    expect(store.classId()).toBe('wizard');
    expect(store.name()).toBe('María Sol');
    store.setClass('wizard');
    store.setName('María Sol');
    expect(store.discarded()).toBe(false);
    fail(http.expectOne(catalog), 500);
    expect(store.catalogError()).toBeTruthy();
    page.destroy();
    enter();
    http.expectOne(catalog).flush([
      {
        ...campaignFixture,
        contentVersion: '2.0.0',
        classes: campaignFixture.classes.slice(0, 1),
      },
    ]);
    expect(readPending()).toEqual({ version: 1, key, payload });
    store.submit();
    http.expectNone(runs);
    store.retryPending();
    const retry = post();
    expect(keyOf(retry)).toBe(key);
    expect(retry.request.body).toEqual(payload);
    retry.flush({ campaignRunId }, { headers: location(campaignRunId) });
    expect(store.confirmedId()).toBe(campaignRunId);
  });

  it('permits explicit replay without the catalog', () => {
    const key = loseResponse();
    page.destroy();
    enter();
    fail(http.expectOne(catalog), 503);
    store.retryPending();
    const retry = post();
    expect(retry.request.body).toEqual(payload);
    expect(keyOf(retry)).toBe(key);
  });

  it.each(['name', 'class', 'discard'])(
    'creates a new identity for identical data after %s',
    (action) => {
      const previous = loseResponse();
      page.destroy();
      open();
      if (action === 'name') {
        store.setName('Otra');
        store.setName('María Sol');
      } else if (action === 'class') {
        store.setClass('fighter');
        store.setClass('wizard');
      } else {
        store.discardPending();
      }
      expect(store.discarded()).toBe(true);
      expect(store.phase()).toBe('editing');
      expect(readPending()).toBeNull();
      store.retryPending();
      http.expectNone(runs);
      store.submit();
      const next = post();
      expect(next.request.body).toEqual(payload);
      expect(keyOf(next)).not.toBe(previous);
      expect(readPending()).toEqual({ version: 1, key: keyOf(next), payload });
    },
  );

  it('cancels explicitly with a warning for the list', () => {
    loseResponse();
    store.cancel();
    expect(readPending()).toBeNull();
    expect(store.discarded()).toBe(true);
    expect(router.navigate).toHaveBeenCalledExactlyOnceWith(['/campaigns'], {
      info: { discardedCreation: true },
    });
  });

  it('cancels a request in flight only on explicit cancellation', () => {
    const request = start();
    store.cancel();
    expect(request.cancelled).toBe(true);
    expect(readPending()).toBeNull();
    expect(store.discarded()).toBe(true);
    expect(store.phase()).toBe('editing');
  });

  it.each(['response', 'error'])('isolates K2 from a late K1 %s and completion', (late) => {
    open();
    const original = new Subject<{ campaignRunId: string }>();
    vi.spyOn(TestBed.inject(CampaignApiService), 'create').mockReturnValueOnce(original);
    store.setName('Lyra');
    store.submit();
    const first = readPending();
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    restore(true);
    expect(store.phase()).toBe('uncertain');
    http.expectOne(catalog).flush([campaignFixture]);
    store.setName('Aldren');
    store.setClass('wizard');
    store.submit();
    const next = post();
    const second = readPending();
    expect(second).not.toEqual(first);
    if (late === 'response') original.next({ campaignRunId });
    else original.error(new Error('Delayed K1'));
    original.complete();
    expect(readPending()).toStrictEqual(second);
    expect(store.name()).toBe('Aldren');
    expect(store.classId()).toBe('wizard');
    expect(store.phase()).toBe('sending');
    expect(store.error()).toBeNull();
    expect(router.navigate).not.toHaveBeenCalled();
    const nextId = crypto.randomUUID();
    next.flush({ campaignRunId: nextId }, { headers: location(nextId) });
    expect(store.confirmedId()).toBe(nextId);
    expect(readPending()).toBeNull();
    expect(router.navigate).toHaveBeenCalledExactlyOnceWith(['/campaigns', nextId], {
      replaceUrl: true,
    });
  });

  it('restores only on persisted pageshow and cancels the previous subscription', () => {
    const first = start();
    restore(false);
    http.expectNone(catalog);
    restore(true);
    expect(first.cancelled).toBe(true);
    expect(store.phase()).toBe('uncertain');
    http.expectOne(catalog).flush([campaignFixture]);
    http.expectNone(runs);
    expect(readPending()).toEqual({ version: 1, key: keyOf(first), payload });
    page.destroy();
    restore(true);
    http.expectNone(catalog);
  });

  it('ignores a stale confirmation when a newer intention already occupies the slot', () => {
    const first = start();
    const next = {
      version: 1,
      key: crypto.randomUUID(),
      payload: { ...payload, protagonist: { name: 'Lyra', classId: 'cleric' } },
    };
    sessionStorage.setItem(pendingSlot, JSON.stringify(next));
    first.flush({ campaignRunId }, { headers: location(campaignRunId) });
    expect(router.navigate).not.toHaveBeenCalled();
    expect(readPending()).toEqual(next);
    expect(store.name()).toBe('Lyra');
    expect(store.phase()).toBe('uncertain');
    http.expectOne(catalog).flush([campaignFixture]);
  });

  it('discards a corrupt draft without network calls and supports manual recovery', () => {
    sessionStorage.setItem(pendingSlot, '{');
    enter();
    expect(readPending()).toBeNull();
    expect(store.catalogError()).toBeTruthy();
    http.expectNone(() => true);
    store.reloadCatalog();
    http.expectOne(catalog).flush([campaignFixture]);
    expect(store.phase()).toBe('editing');
    expect(store.classId()).toBe('fighter');
  });

  it('preserves the intention in memory when writing fails', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    const key = loseResponse();
    expect(store.storageWarning()).toBe(true);
    expect(readPending()).toBeNull();
    restore(true);
    http.expectOne(catalog).flush([campaignFixture]);
    store.retryPending();
    const retry = post();
    expect(keyOf(retry)).toBe(key);
    expect(retry.request.body).toEqual(payload);
  });

  it('does not silently fall back to an insecure key', () => {
    open();
    vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      throw new DOMException('Unavailable');
    });
    store.setName('Darío');
    store.submit();
    expect(store.phase()).toBe('error');
    expect(store.error()).toBeTruthy();
    expect(readPending()).toBeNull();
    http.expectNone(runs);
  });

  it('can retry with the original payload despite a blocked storage getter', () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('Blocked', 'SecurityError');
    });
    const key = loseResponse();
    expect(store.storageWarning()).toBe(true);
    store.retryPending();
    const retry = post();
    expect(keyOf(retry)).toBe(key);
    expect(retry.request.body).toEqual(payload);
    retry.flush({ campaignRunId }, { headers: location(campaignRunId) });
    expect(store.confirmedId()).toBe(campaignRunId);
  });
});
