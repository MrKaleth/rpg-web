import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../../../app.routes';
import { runFixture } from '../../../adventures/testing/adventure.fixture';
import type { Party } from '../../models/party.model';
import { PartyStore } from '../../state/party.store';
import { characterFixture, partyFixture } from '../../testing/party.fixture';

const endpoint = '/api/party';
const completed = runFixture('COMPLETED');
const resultUrl = '/adventures?run=' + completed.id;
const resultEndpoint = '/api/adventure-runs/' + completed.id;

function balances(gold: number, experience: number): Party {
  const receipt = completed.grantedRewards;
  if (!receipt) throw new Error('Expected a rewarded adventure');
  const characters = receipt.experienceGrants.map(({ characterId, characterName }, index) =>
    Object.freeze({
      ...characterFixture,
      id: characterId,
      name: characterName,
      isProtagonist: index === 0,
      partySlot: index,
      level: 1,
      experience,
    }),
  );
  return Object.freeze({ ...partyFixture, gold, characters: Object.freeze(characters) });
}

describe('Party balance recovery through the lazy routes', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), provideHttpClient(), provideHttpClientTesting()],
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
      expect(cards[i].querySelector('.class-line')?.textContent).toContain('Nivel 1');
    });
  }

  it('reads one fresh total on each return and never reapplies a historical receipt', async () => {
    const router = TestBed.inject(Router);
    expect(TestBed.inject(PartyStore, null)).toBeNull();
    showParty(balances(0, 0));
    // El servidor ya incluye otras victorias además del recibo que se vuelve a consultar.
    const current = balances(100, 400);
    for (let visit = 0; visit < 2; visit++) {
      const previous = harness.routeDebugElement?.injector.get(PartyStore);
      await harness.navigateByUrl(resultUrl);
      http.expectOne({ method: 'GET', url: resultEndpoint }).flush(completed);
      harness.detectChanges();
      expect(page().textContent).toContain('Aventura completada');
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

  it('cancels the old activation and rejects a late response after returning', async () => {
    const old = http.expectOne(endpoint);
    await harness.navigateByUrl(resultUrl);
    expect(old.cancelled).toBe(true);
    http.expectOne(resultEndpoint).flush(completed);
    await harness.navigateByUrl('/party');
    showParty(balances(75, 300));
    expect(() => old.flush(balances(0, 0))).toThrow(/cancel/);
    harness.detectChanges();
    expect(page().querySelector('.gold')?.textContent.trim()).toBe('75 de oro');
    expect(page().querySelector('.experience dd')?.textContent.trim()).toBe('300');
  });
});
