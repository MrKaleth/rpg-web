import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../../../app.routes';
import { CampaignsStore } from '../../state/campaigns.store';
import { campaignFixture, detailFixture, summaryFixture } from '../../testing/campaign.fixture';
import { CampaignsPage } from './campaigns-page';

const runs = '/api/campaign-runs';
const catalog = '/api/campaigns';

describe('CampaignsPage', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter(routes)],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  function read() {
    const campaigns = http.expectOne({ method: 'GET', url: catalog });
    const list = http.expectOne({ method: 'GET', url: runs });
    campaigns.flush([campaignFixture]);
    return list;
  }

  it('reads the catalog and an empty collection once and refreshes only persisted pages', () => {
    expect(TestBed.inject(CampaignsStore, null)).toBeNull();
    const fixture = TestBed.createComponent(CampaignsPage);
    const page: HTMLElement = fixture.nativeElement;
    const show = (persisted: boolean) => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted }));
      fixture.detectChanges();
    };
    show(false);
    expect(page.querySelector('[role=status]')?.textContent).toContain('Cargando');
    read().flush([]);
    fixture.detectChanges();
    expect(page.textContent).toContain(campaignFixture.title);
    expect(page.textContent).toContain('Todavía no tienes partidas guardadas');
    expect(page.querySelector('a[href="/campaigns/new"]')?.textContent).toContain('Nueva partida');
    show(false);
    http.expectNone(() => true);
    show(true);
    expect(page.textContent).not.toContain('Todavía no tienes');
    read().flush([summaryFixture]);
    fixture.detectChanges();
    expect(page.textContent).toContain('Dario');
    show(true);
    expect(page.textContent).not.toContain('Dario');
    const pending = read();
    fixture.destroy();
    expect(pending.cancelled).toBe(true);
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
  });

  it('distinguishes identical heroes and reloads the list when returning through the view link', async () => {
    const harness = await RouterTestingHarness.create('/campaigns');
    const second = { ...summaryFixture, campaignRunId: '51c9f3f5-42ed-40da-a8da-a10ffbc5f682' };
    read().flush([summaryFixture, second]);
    harness.detectChanges();
    const links = harness.routeNativeElement!.querySelectorAll<HTMLAnchorElement>('li a');
    expect(links).toHaveLength(2);
    http.expectNone((req) => req.url.startsWith(runs + '/'));
    [summaryFixture, second].forEach((run, i) => {
      const row = links[i];
      expect(row.getAttribute('href')).toBe('/campaigns/' + run.campaignRunId);
      expect(row.querySelector('time')?.dateTime).toBe(run.createdAt);
      expect(row.textContent).toContain(run.campaignRunId.slice(-8).toUpperCase());
      for (const text of ['Dario', 'Guerrero', 'Nivel 1', run.title, 'Abrir partida']) {
        expect(row.textContent).toContain(text);
      }
    });
    links[0].click();
    await harness.fixture.whenStable();
    http.expectOne(runs + '/' + detailFixture.campaignRunId).flush(detailFixture);
    harness.detectChanges();
    harness.routeNativeElement!.querySelector<HTMLAnchorElement>('a[href="/campaigns"]')!.click();
    await harness.fixture.whenStable();
    read().flush([{ ...summaryFixture, protagonist: null, status: 'SUCCESSION_PENDING' }]);
    harness.detectChanges();
    expect(harness.routeNativeElement?.textContent).toContain('Sucesión pendiente');
    expect(harness.routeNativeElement?.textContent).not.toContain('Dario');
  });

  it('reports an explicit discard without recording it in history', async () => {
    const harness = await RouterTestingHarness.create();
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/campaigns', { info: { discardedCreation: true } });
    read().flush([]);
    harness.detectChanges();
    expect(harness.routeNativeElement?.textContent).toContain('Si la partida ya se había guardado');
    await harness.navigateByUrl('/campaigns/' + summaryFixture.campaignRunId);
    http.expectOne(runs + '/' + summaryFixture.campaignRunId).flush(detailFixture);
    await harness.navigateByUrl('/campaigns');
    read().flush([]);
    harness.detectChanges();
    expect(harness.routeNativeElement?.textContent).not.toContain('Has descartado');
  });

  it.each([catalog, runs])('allows a fresh read on an unrelated POST error from %s', (url) => {
    const fixture = TestBed.createComponent(CampaignsPage);
    const page: HTMLElement = fixture.nativeElement;
    const other = http.expectOne(url === catalog ? runs : catalog);
    http
      .expectOne(url)
      .flush(
        { code: 'INVALID_IDEMPOTENCY_KEY', message: 'Hidden details' },
        { status: 400, statusText: 'Bad request' },
      );
    fixture.detectChanges();
    expect(other.cancelled).toBe(true);
    expect(page.textContent).not.toContain('Hidden details');
    const retry = page.querySelector('button');
    expect(retry).not.toBeNull();
    retry!.click();
    read().flush([]);
    fixture.detectChanges();
    expect(page.querySelector('[role=alert]')).toBeNull();
  });

  it('recovers once from a network failure without reopening an old collection', () => {
    const fixture = TestBed.createComponent(CampaignsPage);
    const page: HTMLElement = fixture.nativeElement;
    read().error(new ProgressEvent('error'));
    fixture.detectChanges();
    expect(page.querySelector('[role=alert]')?.textContent).toContain('conexión');
    const retry = page.querySelector('button')!;
    retry.click();
    retry.click();
    read().flush([summaryFixture]);
    fixture.detectChanges();
    expect(page.querySelector('[role=alert]')).toBeNull();
    expect(page.textContent).toContain('Dario');
  });
});
