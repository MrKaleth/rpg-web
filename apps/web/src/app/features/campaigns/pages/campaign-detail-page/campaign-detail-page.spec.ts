import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Subject, of } from 'rxjs';
import { vi } from 'vitest';
import { routes } from '../../../../app.routes';
import { heroFixture } from '../../../party/testing/party.fixture';
import { CampaignApiService } from '../../data-access/campaign-api.service';
import type { CampaignDetail } from '../../models/campaign.model';
import { CampaignDetailStore } from '../../state/campaign-detail.store';
import { detailFixture } from '../../testing/campaign.fixture';

const a = detailFixture.campaignRunId;
const b = '51c9f3f5-42ed-40da-a8da-a10ffbc5f682';
const path = '/campaigns/';
const endpoint = '/api/campaign-runs/';

function secondRun(): CampaignDetail {
  const character = { ...detailFixture.party.characters[0], name: 'Yara' };
  return {
    ...detailFixture,
    campaignRunId: b,
    party: { ...detailFixture.party, characters: [character] },
  };
}

describe('CampaignDetailPage', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter(routes)],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    http.verify();
  });

  function page() {
    harness.detectChanges();
    return harness.routeNativeElement!;
  }

  function request(id: string) {
    return http.expectOne({ method: 'GET', url: endpoint + id });
  }

  it.each([
    ['fighter', 'Guerrero', 12],
    ['cleric', 'Clérigo', 10],
    ['wizard', 'Mago', 8],
  ] as const)(
    'shows a single %s in slot zero, including server progress and resources',
    async (classId, label, hp) => {
      const name = '𐐀'.repeat(24);
      const character = {
        ...detailFixture.party.characters[0],
        ...heroFixture(1, 120, classId),
        id: detailFixture.currentProtagonistId,
        name,
      };
      await harness.navigateByUrl(path + a);
      request(a).flush({
        ...detailFixture,
        party: { ...detailFixture.party, characters: [character] },
      });
      const root = page();
      expect(root.querySelector('h1')?.textContent).toContain(detailFixture.title);
      expect(root.textContent).toContain('En curso');
      expect(root.textContent).toContain('Partida guardada');
      expect(root.querySelectorAll('app-character-card')).toHaveLength(1);
      const card = root.querySelector('article')!;
      expect(card.querySelector('h3')?.textContent).toBe(name);
      for (const text of ['Posición 0', 'Protagonista', label, 'Nivel 1', 'Faltan 180 XP']) {
        expect(card.textContent).toContain(text);
      }
      expect(card.querySelector('img')?.getAttribute('src')).toBe('party/' + classId + '.svg');
      expect(card.querySelector('.stats dd')?.textContent.trim()).toBe(String(hp));
      expect(card.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe('120');
      expect(card.querySelectorAll('app-character-attributes dd')).toHaveLength(6);
      const capacity = card.querySelector('.capacity');
      if (classId === 'fighter') expect(capacity).toBeNull();
      else expect(capacity?.textContent).toContain('2 espacios de nivel 1');
      expect(root.querySelector('button')).toBeNull();
    },
  );

  it('clears A before reading B in the same component, suppressing duplicate and invalid IDs', async () => {
    expect(TestBed.inject(CampaignDetailStore, null)).toBeNull();
    const instance = await harness.navigateByUrl(path + a.toUpperCase());
    request(a).flush(detailFixture);
    expect(page().textContent).toContain('Dario');
    await harness.navigateByUrl(path + a);
    http.expectNone(endpoint + a);
    expect(await harness.navigateByUrl(path + b)).toBe(instance);
    expect(page().textContent).not.toContain('Dario');
    expect(page().querySelector('[role=status]')?.textContent).toContain('Cargando');
    request(b).flush(secondRun());
    expect(page().textContent).toContain('Yara');
    await harness.navigateByUrl(path + 'invalid');
    expect(page().querySelector('[role=alert]')?.textContent).toContain('enlace');
    expect(page().querySelector('article,button')).toBeNull();
  });

  it('cancels both old reads in A → B → A and unsubscribes on destruction', async () => {
    await harness.navigateByUrl(path + a);
    const first = request(a);
    await harness.navigateByUrl(path + b);
    expect(first.cancelled).toBe(true);
    const second = request(b);
    await harness.navigateByUrl(path + a);
    expect(second.cancelled).toBe(true);
    request(a).flush(detailFixture);
    expect(() => first.flush(secondRun())).toThrow(/cancel/);
    expect(() => second.error(new ProgressEvent('error'))).toThrow(/cancel/);
    expect(page().textContent).toContain('Dario');
    await harness.navigateByUrl(path + b);
    const last = request(b);
    harness.fixture.destroy();
    expect(last.cancelled).toBe(true);
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });

  it.each(['success', 'error'])('ignores a late %s from A after B has rendered', async (result) => {
    const late = new Subject<CampaignDetail>();
    vi.spyOn(TestBed.inject(CampaignApiService), 'detail').mockReturnValueOnce(late);
    await harness.navigateByUrl(path + a);
    await harness.navigateByUrl(path + b);
    request(b).flush(secondRun());
    expect(page().textContent).toContain('Yara');
    if (result === 'error') late.error(new Error('late'));
    else late.next(detailFixture);
    late.complete();
    expect(page().textContent).toContain('Yara');
    expect(page().textContent).not.toContain('Dario');
    expect(page().querySelector('[role=alert]')).toBeNull();
  });

  it('rejects a transport result from another campaign and recovers with a fresh GET', async () => {
    vi.spyOn(TestBed.inject(CampaignApiService), 'detail').mockReturnValueOnce(of(secondRun()));
    await harness.navigateByUrl(path + a);
    expect(page().querySelector('[role=alert]')).toBeTruthy();
    expect(page().querySelector('article')).toBeNull();
    const retry = page().querySelector('button')!;
    retry.click();
    retry.click();
    request(a).flush(detailFixture);
    expect(page().textContent).toContain('Dario');
  });

  it('refreshes only the current route once per persisted restoration', async () => {
    const show = (persisted: boolean) =>
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted }));
    await harness.navigateByUrl(path + a);
    show(false);
    request(a).flush(detailFixture);
    await harness.navigateByUrl(path + b);
    request(b).flush(secondRun());
    expect(page().textContent).toContain('Yara');
    show(false);
    http.expectNone(() => true);
    show(true);
    expect(page().querySelector('article')).toBeNull();
    request(b).flush(secondRun());
    expect(page().textContent).toContain('Yara');
  });

  it.each([
    [400, 'enlace', false],
    [403, 'desarrollo', false],
    [404, 'No se encontró', false],
    [500, 'servidor', true],
    [503, 'no están disponibles', true],
  ] as const)('renders a safe error for HTTP %i', async (status, message, retry) => {
    await harness.navigateByUrl(path + a);
    request(a).flush({ message: 'private' }, { status, statusText: 'Error' });
    expect(page().querySelector('[role=alert]')?.textContent).toContain(message);
    expect(page().textContent).not.toContain('private');
    expect(!!page().querySelector('button')).toBe(retry);
    expect(page().querySelector('a[href="/campaigns"]')).toBeTruthy();
    expect(page().querySelector('article')).toBeNull();
  });
});
