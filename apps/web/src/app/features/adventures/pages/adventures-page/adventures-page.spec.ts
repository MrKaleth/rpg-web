import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  adventureFixture,
  encounterFixture,
  RUN_ID,
  runFixture,
  trainingFixture,
} from '../../testing/adventure.fixture';
import { AdventuresPage } from './adventures-page';

const runs = '/api/adventure-runs';
const current = runs + '/' + RUN_ID;
const path = '/adventures?run=' + RUN_ID;

describe('AdventuresPage', () => {
  let harness: RouterTestingHarness;
  let page: HTMLElement;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'adventures', component: AdventuresPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  async function render(url = path) {
    harness = await RouterTestingHarness.create(url);
    const element = harness.routeNativeElement;
    if (!element) throw new Error('Expected the adventure page');
    page = element;
  }

  function find(selector: string) {
    const target = page.querySelector<HTMLElement>(selector);
    if (!target) throw new Error('Missing element ' + selector);
    return target;
  }

  function show(run = runFixture()) {
    http.expectOne({ method: 'GET', url: current }).flush(run);
    harness.detectChanges();
  }

  it('loads the catalog only after 204 and submits a single deliberate start', async () => {
    await render('/adventures');
    expect(page.textContent).toContain('Consultando aventuras');
    expect(find('a').getAttribute('href')).toBe('/party');
    http.expectNone('/api/adventures');
    http.expectOne(runs + '/active').flush(null, { status: 204, statusText: 'No Content' });
    http.expectOne('/api/adventures').flush([trainingFixture(), adventureFixture()]);
    harness.detectChanges();
    const start = find('button.primary');
    start.click();
    start.click();
    harness.detectChanges();
    expect(page.querySelectorAll('button:disabled')).toHaveLength(2);
    const post = http.expectOne({ method: 'POST', url: runs });
    expect(post.request.body).toEqual({ adventureId: adventureFixture().adventureId });
    post.flush({ code: 'PARTY_NOT_READY' }, { status: 422, statusText: 'Unprocessable Entity' });
    harness.detectChanges();
    expect(find('[role=alert]').textContent).toContain('grupo');
    expect(page.querySelectorAll('button:enabled')).toHaveLength(2);
  });

  it('reflects an active attempt in the URL without entering combat or requesting it again', async () => {
    await render('/adventures');
    const run = runFixture();
    http.expectOne(runs + '/active').flush(run);
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(TestBed.inject(Router).url).toBe(path);
    expect(find('h1').textContent.trim()).toBe(run.name);
    expect(find('a.primary').getAttribute('href')).toBe('/combat?id=' + run.activeCombatId);
    expect(page.querySelector('app-adventure-catalog')).toBeNull();
    http.expectNone(current);
  });

  it('prevents a second continue and refreshes the known attempt after a conflict', async () => {
    await render();
    const run = runFixture('BETWEEN_ENCOUNTERS');
    show(run);
    http.expectNone((request) => request.method === 'POST');
    const next = find('button.primary');
    next.click();
    next.click();
    harness.detectChanges();
    const post = http.expectOne({ method: 'POST', url: current + '/continue' });
    expect(post.request.body).toEqual({
      expectedLastCombatId: run.lastCombat.id,
      expectedCombatVersion: run.lastCombat.version,
    });
    expect(page.querySelectorAll('button:enabled')).toHaveLength(0);
    post.flush({ code: 'ADVENTURE_STATE_CONFLICT' }, { status: 409, statusText: 'Conflict' });
    harness.detectChanges();
    expect(page.textContent).toContain('Actualizando');
    expect(page.querySelectorAll('button:enabled')).toHaveLength(0);
    const updated = encounterFixture(1);
    show(updated.run);
    expect(find('a.primary').getAttribute('href')).toBe('/combat?id=' + updated.combat.combatId);
    expect(page.textContent).toContain('Encuentro 2 de 2');
    expect(page.textContent).not.toContain('Continuar aventura');
  });

  it.each(['training', 'adventure', 'between'])(
    'requires confirmation before abandoning %s',
    async (mode) => {
      await render();
      const between = mode === 'between';
      const base = runFixture(between ? 'BETWEEN_ENCOUNTERS' : 'IN_COMBAT');
      const run = mode === 'training' ? { ...base, ...trainingFixture() } : base;
      show(run);
      const trigger = find('button.secondary');
      trigger.focus();
      trigger.click();
      harness.detectChanges();
      const keep = find('dialog .keep');
      expect(document.activeElement).toBe(keep);
      keep.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      harness.detectChanges();
      expect(page.querySelector('dialog')).toBeNull();
      expect(document.activeElement).toBe(trigger);
      http.expectNone(current + '/abandon');

      trigger.click();
      harness.detectChanges();
      const leave = find('dialog .abandon');
      leave.click();
      leave.click();
      harness.detectChanges();
      expect(page.querySelector('dialog,button:enabled')).toBeNull();
      const post = http.expectOne({ method: 'POST', url: current + '/abandon' });
      expect(post.request.body).toEqual({
        expectedLastCombatId: run.lastCombat.id,
        expectedCombatVersion: run.lastCombat.version,
      });
      const result = runFixture('ABANDONED');
      post.flush({
        ...result,
        name: run.name,
        totalEncounters: run.totalEncounters,
        completedEncounters: run.completedEncounters,
        lastCombat: between ? run.lastCombat : result.lastCombat,
      });
      harness.detectChanges();
      expect(find('h2').textContent).toContain('Aventura abandonada');
      expect(page.querySelector('button')).toBeNull();
      expect(find('a.primary').getAttribute('href')).toBe('/adventures');
      expect(find('nav a').getAttribute('href')).toBe('/party');
    },
  );

  it('recovers an uncertain abandonment by reading the same attempt without another POST', async () => {
    await render();
    show();
    find('button.secondary').click();
    harness.detectChanges();
    find('dialog .abandon').click();
    http.expectOne(current + '/abandon').error(new ProgressEvent('error'));
    harness.detectChanges();
    expect(page.textContent).toContain('pudo haberse guardado');
    expect(page.querySelector('dialog,button:enabled,a.primary[href]')).toBeNull();
    show(runFixture('ABANDONED'));
    expect(find('h2').textContent).toContain('Aventura abandonada');
    http.expectNone((request) => request.method === 'POST');
  });

  it('cancels the old read when a historical URL replaces the current query', async () => {
    await render();
    const pending = http.expectOne(current);
    const historical = 'cbdb7fa2-a7f3-4f4e-99a2-ae948b4ae250';
    await harness.navigateByUrl('/adventures?run=' + historical, AdventuresPage);
    expect(harness.routeNativeElement).toBe(page);
    expect(pending.cancelled).toBe(true);
    http.expectOne(runs + '/' + historical).flush({ ...runFixture('COMPLETED'), id: historical });
    harness.detectChanges();
    expect(find('h2').textContent).toContain('Aventura completada');
    expect(page.querySelector('button')).toBeNull();
    expect(find('a.primary').getAttribute('href')).toBe('/adventures');
  });

  it('only reads the receipt on direct entry and when returning to the same result', async () => {
    await render();
    const result = runFixture('COMPLETED');
    show(result);
    expect(find('h1').textContent.trim()).toBe(result.name);
    expect(find('.receipt .gold').textContent).toContain('+25 de oro para el grupo');
    expect(find('nav a').getAttribute('href')).toBe('/party');
    expect(page.querySelectorAll('.receipt .grant')).toHaveLength(3);

    const historical = 'cbdb7fa2-a7f3-4f4e-99a2-ae948b4ae250';
    await harness.navigateByUrl('/adventures?run=' + historical, AdventuresPage);
    expect(page.querySelector('.receipt')).toBeNull();
    http.expectOne({ method: 'GET', url: runs + '/' + historical }).flush({
      ...result,
      id: historical,
      contentVersion: '1.0.0',
      rewardPreview: null,
      grantedRewards: null,
    });
    harness.detectChanges();
    expect(page.querySelector('.receipt')).toBeNull();
    expect(page.textContent).toContain('Aventura completada');

    await harness.navigateByUrl(path, AdventuresPage);
    show(result);
    expect(page.querySelectorAll('.receipt')).toHaveLength(1);
    expect(page.querySelectorAll('.receipt .grant')).toHaveLength(3);
    expect(find('.receipt .gold').textContent).toContain('+25 de oro para el grupo');
    http.expectNone((request) => request.method !== 'GET');
  });

  it.each(['INVALID_REWARD_RECEIPT', 'REWARD_STATE_INCONSISTENT'])(
    'recovers %s by reading the same attempt, without inventing a reward',
    async (code) => {
      await render();
      http
        .expectOne({ method: 'GET', url: current })
        .flush({ code }, { status: 500, statusText: 'Internal Server Error' });
      harness.detectChanges();
      expect(find('[role=alert]').textContent).toContain('recompensas');
      expect(page.querySelector('.receipt,app-reward-preview,app-adventure-result')).toBeNull();
      expect(page.textContent).not.toMatch(/oro|XP/);
      find('.failure button').click();
      harness.detectChanges();
      expect(page.querySelector('.receipt')).toBeNull();
      show(runFixture('COMPLETED'));
      expect(page.querySelector('[role=alert]')).toBeNull();
      expect(find('.receipt h3').textContent).toBe('Recompensas obtenidas');
      http.expectNone((request) => request.method !== 'GET');
    },
  );

  it('offers navigation for an invalid link and a safe retry for a failed read', async () => {
    await render('/adventures?run=no-id');
    expect(find('[role=alert]').textContent).toContain('no es válido');
    expect(find('.failure a').getAttribute('href')).toBe('/adventures');
    await harness.navigateByUrl(path, AdventuresPage);
    http.expectOne(current).flush(null, { status: 503, statusText: 'Service Unavailable' });
    harness.detectChanges();
    const retry = find('.failure button');
    retry.click();
    retry.click();
    show();
    expect(page.querySelector('[role=alert]')).toBeNull();
    expect(page.textContent).toContain('Reanudar combate');
  });
});
