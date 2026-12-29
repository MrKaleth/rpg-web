import { Location } from '@angular/common';
import { provideLocationMocks } from '@angular/common/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { filter, firstValueFrom } from 'rxjs';
import { routes } from '../../../../app.routes';
import { runFixture } from '../../../adventures/testing/adventure.fixture';
import type { Party } from '../../models/party.model';
import { PartyStore } from '../../state/party.store';
import { heroFixture, partyFixture } from '../../testing/party.fixture';

const endpoint = '/api/party';
const completed = runFixture('COMPLETED');
const resultUrl = '/adventures?run=' + completed.id;
const resultEndpoint = '/api/adventure-runs/' + completed.id;

function balances(gold: number, level: 1 | 2, experience: number): Party {
  const receipt = completed.grantedRewards;
  if (!receipt) throw new Error('Expected a rewarded adventure');
  const classes = ['fighter', 'cleric', 'wizard'] as const;
  const characters = receipt.experienceGrants.map(({ characterId, characterName }, index) =>
    Object.freeze({
      ...heroFixture(level, experience, classes[index]),
      id: characterId,
      name: characterName,
      isProtagonist: index === 0,
      partySlot: index,
    }),
  );
  return Object.freeze({ ...partyFixture, gold, characters: Object.freeze(characters) });
}

describe('Party balance recovery through the lazy routes', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        provideLocationMocks(),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create('/party');
  });
  afterEach(() => http.verify());

  function page() {
    const root = harness.routeNativeElement;
    if (!root) throw new Error('Expected a routed page');
    return root;
  }

  function showParty(party: Party) {
    expect(page().querySelector('.summary,article')).toBeNull();
    expect(page().textContent).toContain('Cargando grupo');
    http.expectOne({ method: 'GET', url: endpoint }).flush(party);
    harness.detectChanges();
    expect(page().querySelector('.gold')?.textContent.trim()).toBe(party.gold + ' de oro');
    const cards = page().querySelectorAll('article');
    expect(cards).toHaveLength(party.characters.length);
    party.characters.forEach((character, i) => {
      expect(cards[i].querySelector('h3')?.textContent).toBe(character.name);
      expect(cards[i].querySelector('.experience dd')?.textContent.trim()).toBe(
        String(character.experience),
      );
      expect(cards[i].querySelector('.class-line')?.textContent).toContain(
        'Nivel ' + character.level,
      );
      expect(cards[i].querySelector('.stats dd')?.textContent.trim()).toBe(String(character.maxHp));
      expect(!!cards[i].querySelector('.milestone')).toBe(character.progression.isAtLevelCap);
    });
  }

  it('reads one fresh total on each return and never reapplies a historical receipt', async () => {
    const router = TestBed.inject(Router);
    expect(TestBed.inject(PartyStore, null)).toBeNull();
    showParty(balances(0, 1, 0));
    // El servidor ya incluye otras victorias además del recibo que se vuelve a consultar.
    const current = balances(100, 2, 400);
    for (let visit = 0; visit < 2; visit++) {
      const previous = harness.routeDebugElement?.injector.get(PartyStore);
      await harness.navigateByUrl(resultUrl);
      http.expectOne({ method: 'GET', url: resultEndpoint }).flush(completed);
      harness.detectChanges();
      expect(page().textContent).toContain('Aventura completada');
      expect(page().textContent).not.toMatch(/subida de nivel|nivel máximo disponible/i);
      http.expectNone(endpoint);

      const link = page().querySelector<HTMLAnchorElement>('nav a[href="/party"]');
      if (!link) throw new Error('Missing party link');
      link.click();
      await harness.fixture.whenStable();
      harness.detectChanges();
      expect(router.url).toBe('/party');
      const next = harness.routeDebugElement?.injector.get(PartyStore);
      expect(next).not.toBe(previous);
      expect(next?.party()).toBeNull();
      showParty(current);
      expect(next?.party()).toEqual(current);
    }
    http.expectNone((req) => req.method !== 'GET');
  });

  it('reloads only the requested resource on browser back and forward', async () => {
    const router = TestBed.inject(Router);
    // El harness navega por URL sin arrancar el listener de historial de la aplicación.
    router.setUpLocationChangeListener();
    const location = TestBed.inject(Location);
    const navigateHistory = async (direction: 'back' | 'forward') => {
      const end = firstValueFrom(
        router.events.pipe(filter((event) => event instanceof NavigationEnd)),
      );
      location[direction]();
      await end;
      harness.detectChanges();
    };
    showParty(balances(50, 1, 200));
    await harness.navigateByUrl(resultUrl);
    http.expectOne(resultEndpoint).flush(completed);
    harness.detectChanges();
    await navigateHistory('back');
    expect(router.url).toBe('/party');
    showParty(balances(75, 2, 300));
    await navigateHistory('forward');
    expect(router.url).toBe(resultUrl);
    http.expectOne({ method: 'GET', url: resultEndpoint }).flush(completed);
    harness.detectChanges();
    expect(page().textContent).toContain('Aventura completada');
    http.expectNone(endpoint);
    await navigateHistory('back');
    showParty(balances(100, 2, 400));
  });

  it('cancels the old activation and rejects a late response after returning', async () => {
    const old = http.expectOne(endpoint);
    await harness.navigateByUrl(resultUrl);
    expect(old.cancelled).toBe(true);
    http.expectOne(resultEndpoint).flush(completed);
    await harness.navigateByUrl('/party');
    showParty(balances(75, 2, 300));
    expect(() => old.flush(balances(0, 1, 0))).toThrow(/cancel/);
    harness.detectChanges();
    expect(page().querySelector('.gold')?.textContent.trim()).toBe('75 de oro');
    expect(page().querySelector('.experience dd')?.textContent.trim()).toBe('300');
  });
});
