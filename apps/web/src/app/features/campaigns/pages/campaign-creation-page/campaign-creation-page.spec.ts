import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { vi } from 'vitest';
import { routes } from '../../../../app.routes';
import { pendingSlot } from '../../state/pending-creation';
import { campaignFixture, detailFixture } from '../../testing/campaign.fixture';
import { CampaignCreationPage } from './campaign-creation-page';

const runs = '/api/campaign-runs';
const created = { campaignRunId: detailFixture.campaignRunId };

describe('CampaignCreationPage', () => {
  let http: HttpTestingController;
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter(routes)],
    });
    http = TestBed.inject(HttpTestingController);
    sessionStorage.removeItem(pendingSlot);
  });
  afterEach(() => {
    sessionStorage.removeItem(pendingSlot);
    vi.restoreAllMocks();
    http.verify();
  });
  function render() {
    const fixture = TestBed.createComponent(CampaignCreationPage);
    const page = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    expect(page.textContent).toContain('Cargando');
    http.expectOne('/api/campaigns').flush([campaignFixture]);
    fixture.detectChanges();
    const input = page.querySelector<HTMLInputElement>('#hero-name')!;
    const setName = (name: string) => {
      input.value = name;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    return { fixture, page, input, setName, form: page.querySelector('form')! };
  }

  it('renders the server preview, reports invalid names and keeps the selected class accessible', () => {
    const { fixture, page, input, setName, form } = render();
    expect(input.value).toBe('');
    expect(page.textContent).toContain(campaignFixture.title);
    expect(page.textContent).toContain('Cada elección se guardará automáticamente');
    const radios = page.querySelectorAll<HTMLInputElement>('input[type=radio]');
    expect(radios).toHaveLength(3);
    expect(radios[0].checked).toBe(true);
    expect(page.textContent).toContain('12 PG máximos');
    expect(page.textContent).not.toContain('espacios de nivel');
    radios[1].click();
    fixture.detectChanges();
    expect(page.textContent).toContain('10 PG máximos');
    expect(page.textContent).toContain('2 espacios de nivel 1');
    setName('🌙');
    form.requestSubmit();
    fixture.detectChanges();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(input);
    expect(sessionStorage.getItem(pendingSlot)).toBeNull();
    http.expectNone(runs);
  });

  it.each(['retry', 'discard'])('keeps restored choices separate and explicit (%s)', (action) => {
    const { fixture, form, setName } = render();
    setName('  Dari\u0301o ');
    form.requestSubmit();
    form.requestSubmit();
    fixture.detectChanges();
    const request = http.expectOne(runs);
    const key = request.request.headers.get('Idempotency-Key');
    expect(request.request.body.protagonist.name).toBe('Darío');
    expect(form.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(true);
    request.error(new ProgressEvent('error'));
    fixture.destroy();
    const restored = render();
    expect(restored.input.value).toBe('Darío');
    const choices = restored.page.querySelectorAll<HTMLButtonElement>('.pending button');
    expect(choices[0].textContent).toContain('Reintentar solicitud pendiente');
    expect(choices[1].textContent).toContain('Descartar y empezar una nueva');
    expect(restored.page.textContent).toContain('pudo haberse confirmado');
    restored.form.requestSubmit();
    http.expectNone(runs);
    if (action === 'retry') choices[0].click();
    else {
      choices[1].click();
      restored.fixture.detectChanges();
      http.expectNone(runs);
      expect(sessionStorage.getItem(pendingSlot)).toBeNull();
      restored.form.requestSubmit();
    }
    const second = http.expectOne(runs);
    expect(second.request.body).toEqual(request.request.body);
    expect(second.request.headers.get('Idempotency-Key') === key).toBe(action === 'retry');
    second.flush(
      { code: 'CLASS_NOT_AVAILABLE', message: 'Clase no disponible' },
      { status: 422, statusText: 'Unavailable' },
    );
    http.expectOne('/api/campaigns').flush([campaignFixture]);
    expect(sessionStorage.getItem(pendingSlot)).toBeNull();
  });

  it.each([
    [403, 'DEV_ACCESS_DISABLED'],
    [404, 'DEV_USER_NOT_FOUND'],
  ] as const)('hides the pending creation after a catalog denial with %i', (status, code) => {
    const { fixture, form, setName } = render();
    setName('Darío');
    form.requestSubmit();
    http.expectOne(runs).error(new ProgressEvent('error'));
    fixture.destroy();
    const saved = sessionStorage.getItem(pendingSlot);
    const restored = TestBed.createComponent(CampaignCreationPage);
    const page: HTMLElement = restored.nativeElement;
    http
      .expectOne('/api/campaigns')
      .flush({ code, message: 'Hidden details' }, { status, statusText: 'Denied' });
    restored.detectChanges();
    expect(page.textContent).not.toContain('Darío');
    expect(page.textContent).not.toContain('Hidden details');
    expect(page.querySelector('.pending')).toBeNull();
    expect(sessionStorage.getItem(pendingSlot)).toBe(saved);
    page.querySelector('button')!.click();
    http.expectOne('/api/campaigns').flush([campaignFixture]);
    restored.detectChanges();
    expect(page.querySelector('.pending')?.textContent).toContain('Darío');
    http.expectNone(runs);
  });

  it('opens the confirmed URL and retries only its GET after an outage', async () => {
    const harness = await RouterTestingHarness.create('/campaigns/new');
    http.expectOne('/api/campaigns').flush([campaignFixture]);
    harness.detectChanges();
    const input = harness.routeNativeElement!.querySelector<HTMLInputElement>('#hero-name')!;
    input.value = 'Dario';
    input.dispatchEvent(new Event('input'));
    harness.routeNativeElement!.querySelector('form')!.requestSubmit();
    http.expectOne({ method: 'POST', url: runs }).flush(created, {
      status: 201,
      statusText: 'Created',
      headers: { Location: runs + '/' + created.campaignRunId },
    });
    expect(sessionStorage.getItem(pendingSlot)).toBeNull();
    const url = runs + '/' + created.campaignRunId;
    await vi.waitFor(() =>
      expect(TestBed.inject(Router).url).toBe('/campaigns/' + created.campaignRunId),
    );
    harness.detectChanges();
    http
      .expectOne({ method: 'GET', url })
      .flush(
        { code: 'DATABASE_UNAVAILABLE', message: 'Temporalmente no disponible' },
        { status: 503, statusText: 'Unavailable' },
      );
    harness.detectChanges();
    harness.routeNativeElement!.querySelector('button')!.click();
    http.expectOne({ method: 'GET', url }).flush(detailFixture);
    harness.detectChanges();
    expect(harness.routeNativeElement!.textContent).toContain('Dario');
  });
});
