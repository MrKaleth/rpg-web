import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Status } from './status';

describe('Status', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  function render() {
    const fixture = TestBed.createComponent(Status);
    const page = fixture.nativeElement as HTMLElement;
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    const request = http.expectOne({ method: 'GET', url: '/api/health' });
    return { fixture, page, http, request };
  }

  it('displays the engine identity returned by the API', async () => {
    const { fixture, page, request } = render();
    expect(page.textContent).toContain('Comprobando');
    request.flush({ status: 'ok', engine: { name: 'test-engine' } });
    await fixture.whenStable();
    expect(page.querySelector('h1')?.textContent).toBe('RPG Web');
    expect(page.querySelector('a')?.getAttribute('href')).toBe('/party');
    expect(page.querySelector('a[href="/campaigns"]')?.textContent).toContain('Campañas');
    expect(page.textContent).toContain('Conectada');
    expect(page.textContent).toContain('test-engine');
    expect(page.textContent).toContain('Disponible');
  });

  it('allows a retry after an outage without assuming that the engine is available', async () => {
    const { fixture, page, http, request } = render();
    request.flush(null, { status: 502, statusText: 'Bad Gateway' });
    await fixture.whenStable();
    expect(page.textContent).toContain('No se pudo conectar');
    expect(page.textContent).toContain('Sin verificar');

    page.querySelector('button')?.click();
    fixture.detectChanges();
    http.expectOne('/api/health').flush({ status: 'ok' });
    await fixture.whenStable();
    expect(page.textContent).toContain('Conectada');
    expect(page.textContent).toContain('Sin verificar');
    expect(page.textContent).not.toContain('No se pudo conectar');
  });
});
