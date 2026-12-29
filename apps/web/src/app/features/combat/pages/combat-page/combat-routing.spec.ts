import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../../../app.routes';
import { encounterFixture, runFixture } from '../../../adventures/testing/adventure.fixture';
import { partyFixture } from '../../../party/testing/party.fixture';
import { CombatPlaybackService } from '../../playback/combat-playback.service';
import { CombatStore } from '../../state/combat.store';
import {
  COMBAT_ID,
  combatFixture,
  finishedFixture,
  wizardFixture,
} from '../../testing/combat.fixture';
import { CombatPage } from './combat-page';

const active = '/api/combats/active';
const activeRun = '/api/adventure-runs/active';
const combatUrl = '/combat?id=' + COMBAT_ID;
const combatApi = '/api/combats/' + COMBAT_ID;
const nextId = '93b1a666-cc73-441c-954b-f2c627adec40';

describe('Combat routing', () => {
  let router: Router;
  let harness: RouterTestingHarness;
  let http: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => http.verify());

  function context() {
    const page = harness.routeNativeElement;
    const injector = harness.routeDebugElement?.injector;
    if (!page || !injector) throw new Error('Expected an active combat page');
    return {
      page,
      store: injector.get(CombatStore),
      playback: injector.get(CombatPlaybackService),
    };
  }

  async function expectReplacement(id: string) {
    await harness.fixture.whenStable();
    expect(router.url).toBe('/combat?id=' + id);
    expect(router.lastSuccessfulNavigation()?.extras.replaceUrl).toBe(true);
    http.expectNone('/api/combats/' + id);
  }

  async function beginPlayback() {
    const component = await harness.navigateByUrl(combatUrl, CombatPage);
    const { store, playback } = context();
    http.expectOne(combatApi).flush(combatFixture());
    store.selectAbility('sword-strike');
    store.selectTarget('e1');
    http.expectOne(combatApi + '/actions').flush(
      wizardFixture({
        version: 1,
        events: [
          { type: 'ABILITY_USED', actorId: 'p2', abilityId: 'sword-strike', targetIds: ['e1'] },
          { type: 'TURN_STARTED', actorId: 'p3', round: 1 },
        ],
      }),
    );
    expect(store.phase()).toBe('replaying');
    expect(playback.log()).not.toEqual([]);
    return { component, store, playback };
  }

  it('keeps /combat unchanged after both 204s and replaces it on explicit creation', async () => {
    await harness.navigateByUrl('/combat', CombatPage);
    const { store, page } = context();
    expect(store.phase()).toBe('loading');
    http.expectOne(active).flush(null, { status: 204, statusText: 'No Content' });
    expect(store.phase()).toBe('loading');
    http.expectOne(activeRun).flush(null, { status: 204, statusText: 'No Content' });
    harness.detectChanges();
    expect(router.url).toBe('/combat');
    expect(store.phase()).toBe('idle');
    http.expectNone('/api/combats');
    const start = Array.from(page.querySelectorAll('button')).find((button) =>
      /iniciar combate/i.test(button.textContent),
    );
    expect(start).toBeDefined();
    start?.click();
    http.expectOne({ method: 'POST', url: '/api/combats' }).flush(combatFixture());
    await expectReplacement(COMBAT_ID);
    expect(store.phase()).toBe('ready');
  });

  it('links to the transition without starting a training while a run is between encounters', async () => {
    await harness.navigateByUrl('/combat', CombatPage);
    const { store, page } = context();
    const run = runFixture('BETWEEN_ENCOUNTERS');
    http.expectOne(active).flush(null, { status: 204, statusText: 'No Content' });
    harness.detectChanges();
    expect(page.querySelector('.training')).toBeNull();
    http.expectOne(activeRun).flush(run);
    harness.detectChanges();
    expect(store.phase()).toBe('between');
    expect(page.textContent).toContain(run.lastCombat.name);
    expect(page.textContent).toContain(run.name);
    expect(page.textContent).not.toContain('Iniciar combate');
    const access = page.querySelector('.training a');
    expect(access?.textContent).toContain('Continuar aventura');
    expect(access?.getAttribute('href')).toBe('/adventures?run=' + run.id);
    expect(router.url).toBe('/combat');
    http.expectNone((req) => req.method === 'POST');
  });

  it('reads /active once and keeps the page instance when the id is supplied by the server', async () => {
    await harness.navigateByUrl('/combat', CombatPage);
    const { store } = context();
    http.expectOne(active).flush(combatFixture({ version: 5 }));
    await expectReplacement(COMBAT_ID);
    expect(context().store).toBe(store);
    expect(store.confirmedCombat()?.version).toBe(5);
    expect(store.phase()).toBe('ready');
  });

  it('restores a direct URL without an active lookup, historical events or a write', async () => {
    await harness.navigateByUrl(combatUrl, CombatPage);
    const { store, playback } = context();
    http.expectNone(active);
    http.expectOne({ method: 'GET', url: combatApi }).flush(wizardFixture({ version: 8 }));
    harness.detectChanges();
    expect(router.url).toBe(combatUrl);
    expect(store.phase()).toBe('ready');
    expect(playback.displayState()?.activeCombatantId).toBe('p3');
    expect(playback.log()).toEqual([]);
  });

  it.each(['conflict', 'lost response'])(
    'recovers the final combat and its confirmed receipt after %s without replay or resubmission',
    async (failure) => {
      const { combat } = structuredClone(encounterFixture(1));
      combat.events = [];
      combat.state.combatants['e2'].currentHp = 0;
      combat.state.combatants['e1'].currentHp = 2;
      const path = '/api/combats/' + combat.combatId;
      await harness.navigateByUrl('/combat?id=' + combat.combatId, CombatPage);
      const { store, playback, page } = context();
      http.expectOne({ method: 'GET', url: path }).flush(combat);
      store.selectAbility('sword-strike');
      store.selectTarget('e1');
      const submission = http.expectOne({ method: 'POST', url: path + '/actions' });
      if (failure === 'conflict') {
        submission.flush(
          { code: 'COMBAT_VERSION_CONFLICT' },
          { status: 409, statusText: 'Conflict' },
        );
      } else {
        submission.error(new ProgressEvent('error'));
      }
      expect(store.phase()).toBe('syncing');
      expect(store.canAct()).toBe(false);
      const final = structuredClone(combat);
      final.version++;
      final.status = 'VICTORY';
      final.runPhase = 'COMPLETED';
      final.availableActions = [];
      final.state.phase = 'FINISHED';
      final.state.activeCombatantId = null;
      final.state.outcome = 'VICTORY';
      final.state.combatants['e1'].currentHp = 0;
      http.expectOne({ method: 'GET', url: path }).flush(final);
      harness.detectChanges();
      expect(store.phase()).toBe('finished');
      expect(playback.log().map((entry) => entry.kind)).toEqual(['info']);
      expect(store.confirmedCombat()?.events).toEqual([]);
      const destination = page.querySelector('app-combat-result a')?.getAttribute('href');
      expect(destination).toBe('/adventures?run=' + combat.adventureRunId);
      if (!destination) throw new Error('Expected an adventure link');
      await harness.navigateByUrl(destination);
      const result = runFixture('COMPLETED');
      http.expectOne({ method: 'GET', url: '/api/adventure-runs/' + result.id }).flush(result);
      harness.detectChanges();
      const receipt = harness.routeNativeElement?.querySelector('app-adventure-result');
      expect(receipt?.textContent).toContain('Recompensas obtenidas');
      expect(receipt?.textContent).toContain('+25 de oro');
      expect(receipt?.textContent?.match(/\+100 XP/g)).toHaveLength(3);
      http.expectNone((request) => request.method === 'POST');
    },
  );

  it.each([
    ['invalid', 0],
    [COMBAT_ID, 400],
    [COMBAT_ID, 404],
  ] as const)(
    'keeps an inaccessible id %s (status %i) and offers explicit navigation',
    async (id, status) => {
      const url = '/combat?id=' + id;
      await harness.navigateByUrl(url, CombatPage);
      if (status) {
        http
          .expectOne(combatApi)
          .flush(
            { code: status === 400 ? 'INVALID_COMBAT_ID' : 'COMBAT_NOT_FOUND' },
            { status, statusText: 'Failure' },
          );
      }
      harness.detectChanges();
      const { page, store } = context();
      expect(store.phase()).toBe('error');
      expect(router.url).toBe(url);
      expect(page.querySelector('a[href="/party"]')).toBeTruthy();
      expect(page.querySelector('a[href="/combat"]')).toBeTruthy();
      http.expectNone(active);
    },
  );

  it('keeps a finished combat on screen while starting the next one and replaces its URL', async () => {
    await harness.navigateByUrl(combatUrl, CombatPage);
    const { page, store } = context();
    http.expectOne(combatApi).flush(finishedFixture('VICTORY'));
    harness.detectChanges();
    expect(store.phase()).toBe('finished');
    expect(page.textContent).toMatch(/victoria/i);
    const button = page.querySelector<HTMLButtonElement>('app-combat-result button');
    expect(button).toBeTruthy();
    button?.click();
    harness.detectChanges();
    expect(store.isStarting()).toBe(true);
    expect(page.textContent).toMatch(/victoria/i);
    http
      .expectOne({ method: 'POST', url: '/api/combats' })
      .flush(combatFixture({ combatId: nextId }));
    await expectReplacement(nextId);
    expect(store.phase()).toBe('ready');
    expect(page.querySelector('app-combat-result')).toBeNull();
  });

  it('clears ongoing playback on a query change even when Angular reuses the page', async () => {
    const { component, playback, store } = await beginPlayback();
    expect(await harness.navigateByUrl('/combat?id=' + nextId, CombatPage)).toBe(component);
    expect(store.phase()).toBe('loading');
    expect(playback.displayState()).toBeNull();
    expect(playback.log()).toEqual([]);
    http
      .expectOne('/api/combats/' + nextId)
      .flush({ ...finishedFixture('DEFEAT'), combatId: nextId });
    playback.skip();
    expect(store.phase()).toBe('finished');
    expect(store.confirmedCombat()?.combatId).toBe(nextId);
    expect(playback.log()).toEqual([]);
    await harness.navigateByUrl(combatUrl, CombatPage);
    http.expectOne(combatApi).flush(wizardFixture({ version: 1 }));
    expect(store.confirmedCombat()?.combatId).toBe(COMBAT_ID);
    expect(store.phase()).toBe('ready');
  });

  it('destroys both providers on exit and restores the confirmed state on reentry', async () => {
    const { playback, store } = await beginPlayback();
    expect(TestBed.inject(CombatStore, null)).toBeNull();
    expect(TestBed.inject(CombatPlaybackService, null)).toBeNull();
    await harness.navigateByUrl('/party');
    http.expectOne('/api/party').flush(partyFixture);
    expect(playback.displayState()).toBeNull();
    expect(playback.log()).toEqual([]);
    await harness.navigateByUrl(combatUrl, CombatPage);
    const current = context();
    expect(current.store).not.toBe(store);
    expect(current.playback).not.toBe(playback);
    http.expectOne(combatApi).flush(wizardFixture({ version: 1 }));
    expect(current.playback.log()).toEqual([]);
    expect(current.store.phase()).toBe('ready');
  });
});
