import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { encounterInfo, readEncounterInfo } from './encounter-navigation';
import { encounterFixture } from './testing/adventure.fixture';

describe('Encounter navigation through the lazy routes', () => {
  let harness: RouterTestingHarness;
  let router: Router;
  let http: HttpTestingController;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter(routes)],
    });
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    harness = await RouterTestingHarness.create();
  });
  afterEach(() => http.verify());

  for (const index of [0, 1] as const) {
    it('plays encounter ' + index + ' on first entry and never reuses its events', async () => {
      const response = encounterFixture(index);
      const { combat } = response;
      const url = '/combat?id=' + combat.combatId;
      const info = encounterInfo(response);
      expect(await router.navigateByUrl(url, { info })).toBe(true);
      harness.detectChanges();
      expect(router.currentNavigation()).toBeNull();
      expect(harness.routeNativeElement?.querySelector('.skip')).toBeTruthy();
      http.expectNone('/api/combats/' + combat.combatId);
      expect(readEncounterInfo(info, combat.combatId)).toBeNull();
      const other = encounterFixture(index === 0 ? 1 : 0).combat;
      await harness.navigateByUrl('/combat?id=' + other.combatId);
      http.expectOne('/api/combats/' + other.combatId).flush({ ...other, events: [] });
      await harness.navigateByUrl(url);
      http.expectOne('/api/combats/' + combat.combatId).flush({ ...combat, events: [] });
      harness.detectChanges();
      expect(harness.routeNativeElement?.querySelector('.skip')).toBeNull();
    });
  }

  it('uses the normal GET on direct access, forged info and mismatched identities', async () => {
    const initial = encounterFixture();
    const { combat, run } = initial;
    const cases: unknown[] = [
      undefined,
      initial,
      { combat },
      encounterInfo(encounterFixture(1)),
      encounterInfo({ run: { ...run, id: run.id + '-other' }, combat }),
      encounterInfo({ run, combat: { ...combat, events: [] } }),
      encounterInfo({
        run,
        combat: { ...combat, state: { ...combat.state, initiativeOrder: ['unknown'] } },
      }),
    ];
    for (const info of cases) {
      await router.navigateByUrl('/combat?id=' + combat.combatId, { info });
      http.expectOne('/api/combats/' + combat.combatId).flush({ ...combat, events: [] });
      harness.detectChanges();
      expect(harness.routeNativeElement?.querySelector('.skip')).toBeNull();
      await harness.navigateByUrl('/party');
      http.expectOne('/api/party').flush(null, { status: 404, statusText: 'Not found' });
    }
  });
});
