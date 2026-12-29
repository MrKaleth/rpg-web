import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { createEnvironmentInjector, EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { readEncounterInfo } from '../encounter-navigation';
import type { AdventureRunResponseDto } from '../models/adventure.model';
import {
  adventureFixture,
  encounterFixture,
  RUN_ID,
  runFixture,
  trainingFixture,
} from '../testing/adventure.fixture';
import { AdventureStore } from './adventure.store';

const runs = '/api/adventure-runs';
const active = runs + '/active';
const current = runs + '/' + RUN_ID;
const catalog = '/api/adventures';
const otherId = 'facfddf4-d098-4abc-8970-1c96e03deb65';
const hideout = adventureFixture();

function noActive(request: TestRequest) {
  request.flush(null, { status: 204, statusText: 'No Content' });
}

function reject(request: TestRequest, status: number, code: string) {
  request.flush({ code, message: 'Internal details' }, { status, statusText: 'Failure' });
}

describe('AdventureStore', () => {
  let store: AdventureStore;
  let http: HttpTestingController;
  let router: Router;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        AdventureStore,
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    store = TestBed.inject(AdventureStore);
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
  });
  afterEach(() => http.verify());

  function openCatalog() {
    store.enter(null);
    noActive(http.expectOne(active));
    http.expectOne(catalog).flush([trainingFixture(), hideout]);
  }

  function open(run: AdventureRunResponseDto) {
    store.enter(run.id);
    http.expectOne({ method: 'GET', url: runs + '/' + run.id }).flush(run);
  }

  function begin() {
    openCatalog();
    store.start(hideout.adventureId);
    return http.expectOne({ method: 'POST', url: runs });
  }

  function abandon() {
    store.requestAbandon();
    store.confirmAbandon();
    return http.expectOne({ method: 'POST', url: current + '/abandon' });
  }

  function expectBlocked() {
    expect(store.canStart()).toBe(false);
    expect(store.canContinue()).toBe(false);
    expect(store.canAbandon()).toBe(false);
    store.confirmAbandon();
    store.requestAbandon();
    store.confirmAbandon();
    store.continue();
    store.start(hideout.adventureId);
    http.expectNone((request) => request.method === 'POST');
  }

  it('loads the catalog only after a 204 and accepts only offered adventures', () => {
    expect(store.phase()).toBe('loading');
    store.enter(null);
    store.enter(null);
    expectBlocked();
    http.expectNone(catalog);
    noActive(http.expectOne(active));
    expect(store.phase()).toBe('loading');
    http.expectOne(catalog).flush([hideout]);
    expect(store.phase()).toBe('catalog');
    expect(store.run()).toBeNull();
    expect(store.catalog()).toEqual([hideout]);
    expect(store.canStart()).toBe(true);
    store.start('unknown');
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it.each(['IN_COMBAT', 'BETWEEN_ENCOUNTERS'] as const)(
    'reflects an active %s once without reopening the combat',
    (phase) => {
      const run = runFixture(phase);
      store.enter(null);
      http.expectOne(active).flush(run);
      expect(store.run()).toEqual(run);
      expect(store.phase()).toBe('run');
      expect(store.catalog()).toEqual([]);
      expect(store.canStart()).toBe(false);
      expect(store.canContinue()).toBe(phase === 'BETWEEN_ENCOUNTERS');
      expect(store.canAbandon()).toBe(true);
      expect(router.navigate).toHaveBeenCalledExactlyOnceWith(['/adventures'], {
        queryParams: { run: RUN_ID },
        replaceUrl: true,
      });
      store.enter(RUN_ID);
      expect(store.run()).toEqual(run);
    },
  );

  it.each(['COMPLETED', 'FAILED', 'ABANDONED'] as const)(
    'opens historical %s without /active or stale actions',
    (phase) => {
      const run = runFixture(phase);
      open(run);
      expect(store.run()).toEqual(run);
      expectBlocked();
      expect(router.navigate).not.toHaveBeenCalled();
    },
  );

  it('follows advertised operations and the version of the displayed run', () => {
    const run = runFixture('BETWEEN_ENCOUNTERS');
    open({ ...run, operations: ['ABANDON'] });
    store.continue();
    expect(store.canContinue()).toBe(false);
    const request = abandon();
    expect(request.request.body).toEqual({
      expectedLastCombatId: run.lastCombat.id,
      expectedCombatVersion: run.lastCombat.version,
    });
    request.flush({ ...runFixture('ABANDONED'), lastCombat: run.lastCombat });
    expectBlocked();
  });

  it.each([0, 1] as const)(
    'starts encounter %i only once and sends its events through transient routing info',
    (index) => {
      const response = encounterFixture(index);
      let request: TestRequest;
      if (index === 0) {
        request = begin();
        expect(store.phase()).toBe('starting');
        expect(store.startingId()).toBe(hideout.adventureId);
        expect(store.catalog()).toEqual([trainingFixture(), hideout]);
      } else {
        const between = runFixture('BETWEEN_ENCOUNTERS');
        open(between);
        store.continue();
        expect(store.phase()).toBe('continuing');
        expect(store.run()).toEqual(between);
        request = http.expectOne({ method: 'POST', url: current + '/continue' });
        expect(request.request.body).toEqual({
          expectedLastCombatId: between.lastCombat.id,
          expectedCombatVersion: between.lastCombat.version,
        });
      }
      expectBlocked();
      request.flush(response);
      expectBlocked();
      expect(router.navigate).toHaveBeenCalledOnce();
      const [[path, extras]] = vi.mocked(router.navigate).mock.calls;
      expect(path).toEqual(['/combat']);
      expect(extras?.queryParams).toEqual({ id: response.combat.combatId });
      expect(extras?.state).toBeUndefined();
      expect(readEncounterInfo(extras?.info, response.combat.combatId)).toEqual(response.combat);
    },
  );

  it('recovers the committed attempt by id when navigation to combat is cancelled', async () => {
    vi.mocked(router.navigate).mockResolvedValueOnce(false);
    begin().flush(encounterFixture());
    await Promise.resolve();
    expect(store.phase()).toBe('syncing');
    http.expectOne(current).flush(runFixture());
    expect(store.run()).toEqual(runFixture());
    expect(store.notice()).toContain('recuperado');
  });

  it('requires explicit abandonment, allows cancellation and blocks a second write', () => {
    const between = runFixture('BETWEEN_ENCOUNTERS');
    open(between);
    store.confirmAbandon();
    store.requestAbandon();
    expect(store.abandonPending()).toBe(true);
    expect(store.canContinue()).toBe(false);
    store.continue();
    store.cancel();
    store.confirmAbandon();
    expect(store.abandonPending()).toBe(false);
    expect(store.canContinue()).toBe(true);
    http.expectNone((request) => request.method === 'POST');
    const request = abandon();
    expect(store.phase()).toBe('abandoning');
    expect(store.abandonPending()).toBe(false);
    expect(store.run()).toEqual(between);
    expectBlocked();
    const result = { ...runFixture('ABANDONED'), lastCombat: between.lastCombat };
    request.flush(result);
    expect(store.phase()).toBe('run');
    expect(store.run()).toEqual(result);
    expectBlocked();
  });

  it.each(['ACTIVE_ADVENTURE_EXISTS', 'ACTIVE_COMBAT_EXISTS'])(
    'reads the active run after %s and offers an explicit resume',
    (code) => {
      reject(begin(), 409, code);
      expect(store.phase()).toBe('syncing');
      expectBlocked();
      http.expectOne(active).flush(runFixture());
      expect(store.notice()).toContain('actualizado');
      expect(store.run()).toEqual(runFixture());
      expect(router.navigate).toHaveBeenCalledWith(['/adventures'], {
        queryParams: { run: RUN_ID },
        replaceUrl: true,
      });
    },
  );

  it.each(['continue', 'abandon'])(
    'recovers the specific attempt when a stale %s loses the race',
    (operation) => {
      open(runFixture('BETWEEN_ENCOUNTERS'));
      if (operation === 'continue') store.continue();
      else {
        store.requestAbandon();
        store.confirmAbandon();
      }
      reject(http.expectOne(current + '/' + operation), 409, 'ADVENTURE_STATE_CONFLICT');
      expectBlocked();
      http.expectNone(active);
      http.expectOne(current).flush(runFixture('COMPLETED'));
      expect(store.run()?.runPhase).toBe('COMPLETED');
      expect(store.run()?.grantedRewards).toEqual(runFixture('COMPLETED').grantedRewards);
      expect(store.abandonPending()).toBe(false);
      expect(store.notice()).toContain('actualizado');
      expectBlocked();
    },
  );

  it('re-reads the active run and catalog after a stale start and waits for a new choice', () => {
    reject(begin(), 409, 'ADVENTURE_STATE_CONFLICT');
    expect(store.phase()).toBe('syncing');
    expectBlocked();
    noActive(http.expectOne({ method: 'GET', url: active }));
    expectBlocked();
    const training = trainingFixture();
    http.expectOne({ method: 'GET', url: catalog }).flush([training]);
    expect(store.catalog()).toEqual([training]);
    expect(store.notice()).toContain('grupo ha cambiado');
    expect(store.canStart()).toBe(true);
    store.start(hideout.adventureId);
    http.expectNone((request) => request.method === 'POST');
    expect(router.navigate).not.toHaveBeenCalled();
    store.start(training.adventureId);
    const explicit = http.expectOne({ method: 'POST', url: runs });
    expect(explicit.request.body).toEqual({ adventureId: training.adventureId });
    reject(explicit, 409, 'ADVENTURE_STATE_CONFLICT');
    http.expectOne(active).flush(runFixture());
    expect(store.run()).toEqual(runFixture());
    expect(store.canStart()).toBe(false);
    expect(router.navigate).toHaveBeenCalledExactlyOnceWith(['/adventures'], {
      queryParams: { run: RUN_ID },
      replaceUrl: true,
    });
  });

  it('allows another explicit decision after a 422 while keeping the confirmed state', () => {
    const run = runFixture('BETWEEN_ENCOUNTERS');
    open(run);
    store.continue();
    reject(http.expectOne(current + '/continue'), 422, 'INVALID_DECISION');
    expect(store.run()).toEqual(run);
    expect(store.error()).toContain('operación');
    expect(store.canContinue()).toBe(true);
    expect(store.canAbandon()).toBe(true);
    store.requestAbandon();
    expect(store.error()).toBeNull();
  });

  it.each(['INVALID_REWARD_RECEIPT', 'REWARD_STATE_INCONSISTENT', 'malformed success'])(
    'recovers the exact receipt by GET after %s without substituting a preview',
    (code) => {
      store.enter(RUN_ID);
      const read = http.expectOne({ method: 'GET', url: current });
      if (code === 'malformed success')
        read.flush({ ...runFixture('COMPLETED'), grantedRewards: {} });
      else reject(read, 500, code);
      expect(store.phase()).toBe('error');
      expect(store.error()).toContain('recompensas');
      expect(store.error()).not.toContain('Internal details');
      expect(store.run()).toBeNull();
      expect(store.canRetry()).toBe(true);
      store.retry();
      store.retry();
      expectBlocked();
      const completed = runFixture('COMPLETED');
      http.expectOne({ method: 'GET', url: current }).flush(completed);
      expect(store.run()).toEqual(completed);
      expect(store.error()).toBeNull();
      expect(store.canRetry()).toBe(false);
      expectBlocked();
      expect(router.navigate).not.toHaveBeenCalled();
    },
  );

  it('recovers the confirmed outcome by ID after a lost response and never repeats the decision', () => {
    open(runFixture('BETWEEN_ENCOUNTERS'));
    store.continue();
    http
      .expectOne({ method: 'POST', url: current + '/continue' })
      .error(new ProgressEvent('error'));
    expectBlocked();
    const result = runFixture('COMPLETED');
    http.expectOne({ method: 'GET', url: current }).flush(result);
    expect(store.run()).toEqual(result);
    expect(store.notice()).toContain('consultado');
    expectBlocked();
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('resynchronizes an invalid continuation receipt without opening or creating a combat again', () => {
    open(runFixture('BETWEEN_ENCOUNTERS'));
    store.continue();
    const response = encounterFixture(1);
    http.expectOne({ method: 'POST', url: current + '/continue' }).flush({
      ...response,
      run: { ...response.run, grantedRewards: { gold: 2 } },
    });
    expect(store.phase()).toBe('syncing');
    expectBlocked();
    http.expectOne({ method: 'GET', url: current }).flush(response.run);
    expect(store.run()).toEqual(response.run);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('keeps the catalog when a party is not prepared', () => {
    reject(begin(), 422, 'PARTY_NOT_READY');
    expect(store.phase()).toBe('catalog');
    expect(store.error()).toContain('grupo');
    expect(store.canStart()).toBe(true);
  });

  it('checks /active after an interrupted start, then lets the player choose when nothing is active', () => {
    begin().error(new ProgressEvent('error'));
    expect(store.phase()).toBe('syncing');
    expectBlocked();
    noActive(http.expectOne(active));
    http.expectOne(catalog).flush([hideout]);
    expect(store.notice()).toContain('pudo haberse guardado');
    expect(store.canStart()).toBe(true);
  });

  it('restores a committed continuation via GET while keeping the new battle unopened', () => {
    open(runFixture('BETWEEN_ENCOUNTERS'));
    store.continue();
    http.expectOne(current + '/continue').error(new ProgressEvent('timeout'));
    expectBlocked();
    const { run } = encounterFixture(1);
    http.expectOne(current).flush(run);
    expect(store.run()).toEqual(run);
    expect(store.notice()).toContain('pudo haberse guardado');
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it.each([500, 503])(
    'retries only the read when abandonment and its recovery fail with HTTP %i',
    (status) => {
      open(runFixture());
      reject(abandon(), status, 'FAILURE');
      expectBlocked();
      reject(http.expectOne(current), status, 'FAILURE');
      expect(store.phase()).toBe('error');
      expect(store.error()).toContain('pudo haberse guardado');
      expect(store.error()).not.toContain('Internal details');
      expect(store.canRetry()).toBe(true);
      store.retry();
      store.retry();
      expectBlocked();
      http.expectOne(current).flush(runFixture('ABANDONED'));
      expect(store.run()?.runPhase).toBe('ABANDONED');
      expect(store.error()).toBeNull();
      expectBlocked();
    },
  );

  it.each(['', 'invalid', '/active'])('keeps an invalid link "%s" local', (id) => {
    store.enter(id);
    expect(store.phase()).toBe('error');
    expect(store.error()).toContain('enlace');
    expectBlocked();
    expect(store.canRetry()).toBe(false);
  });

  it.each([400, 403, 404])('does not fall back to another run on HTTP %i', (status) => {
    store.enter(RUN_ID);
    reject(http.expectOne(current), status, 'ADVENTURE_RUN_NOT_FOUND');
    expect(store.phase()).toBe('error');
    expect(store.canRetry()).toBe(false);
    expect(store.error()).not.toContain('Internal details');
    expectBlocked();
  });

  it('discards obsolete responses while the component is reused and does not restore a pending confirmation', () => {
    store.enter(null);
    noActive(http.expectOne(active));
    const stale = http.expectOne(catalog);
    store.enter(RUN_ID);
    expect(stale.cancelled).toBe(true);
    http.expectOne(current).flush(runFixture());
    const previous = abandon();
    store.enter(otherId);
    expect(previous.cancelled).toBe(true);
    expect(store.run()).toBeNull();
    const target = { ...runFixture('FAILED'), id: otherId };
    http.expectOne(runs + '/' + otherId).flush(target);
    expect(() => previous.flush(runFixture('ABANDONED'))).toThrow(/cancel/);
    expect(store.run()).toEqual(target);
    expect(store.abandonPending()).toBe(false);
  });

  it('cancels the request on page destruction', () => {
    const injector = createEnvironmentInjector(
      [AdventureStore],
      TestBed.inject(EnvironmentInjector),
    );
    injector.get(AdventureStore).enter(RUN_ID);
    const request = http.expectOne(current);
    injector.destroy();
    expect(request.cancelled).toBe(true);
  });
});
