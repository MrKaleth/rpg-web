import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { characterFixture, heroFixture, partyFixture } from '../../testing/party.fixture';
import { PartyPage } from './party-page';

describe('PartyPage', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  function render() {
    const fixture = TestBed.createComponent(PartyPage);
    const page: HTMLElement = fixture.nativeElement;
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    const request = http.expectOne({ method: 'GET', url: '/api/party' });
    return { fixture, page, http, request };
  }

  it('renders the group, slot zero, protagonist, statistics and all six attributes', async () => {
    const { fixture, page, request } = render();
    expect(page.textContent).toContain('Cargando grupo');
    expect(page.textContent).not.toContain('todavía no contiene');
    request.flush(partyFixture);
    await fixture.whenStable();
    const card = page.querySelector('article');
    expect(page.querySelector('h2')?.textContent).toContain(partyFixture.name);
    expect(page.textContent).toContain('73 de oro');
    expect(page.textContent).toContain('1 activo');
    expect(page.querySelector('a')?.getAttribute('href')).toBe('/');
    expect(page.querySelector('a[href="/adventures"]')?.textContent).toContain('Aventuras');
    expect(page.querySelector('a[href="/combat"]')?.textContent).toContain('Entrenamiento');
    expect(page.textContent).not.toContain('En reserva');
    expect(card?.querySelector('h3')?.textContent).toBe('Vera');
    for (const text of ['Posición 0', 'Protagonista', 'Guerrero', 'Nivel 4']) {
      expect(card?.textContent).toContain(text);
    }
    const labels = Array.from(page.querySelectorAll('dt'), (dt) => dt.textContent.trim());
    const values = Array.from(page.querySelectorAll('dd'), (dd) => Number(dd.textContent));
    expect(labels).toEqual([
      'PG máximos',
      'XP acumulada',
      'FUE',
      'DES',
      'CON',
      'INT',
      'SAB',
      'CAR',
    ]);
    expect(card?.querySelector('.experience abbr')?.getAttribute('aria-label')).toBe('Experiencia');
    expect(values).toEqual([35, 1280, 17, 11, 15, 9, 13, 8]);
    expect(card?.querySelector('.milestone')?.textContent).toContain(
      'Nivel máximo disponible alcanzado',
    );
  });

  it('keeps long names and large balances accessible with the level supplied by the server', async () => {
    const { fixture, page, request } = render();
    const name = 'Adelina de la Frontera de los Bosques del Norte';
    const amount = 2_147_483_647;
    request.flush({
      ...partyFixture,
      gold: amount,
      characters: [{ ...heroFixture(1, amount), name }],
    });
    await fixture.whenStable();
    expect(page.querySelector('.gold')?.textContent.trim()).toBe(amount + ' de oro');
    expect(page.querySelector('h3')?.textContent).toBe(name);
    expect(page.querySelector('.class-line')?.textContent).toContain('Nivel 1');
    expect(page.querySelector('.experience dd')?.textContent.trim()).toBe(String(amount));
    expect(page.querySelector('[role=progressbar],progress')).toBeNull();
    expect(page.querySelector('.milestone')?.textContent).toContain('Subida de nivel pendiente');
    for (const selector of ['.gold', '.experience dd']) {
      const value = page.querySelector(selector);
      expect(value?.closest('[aria-hidden=true]')).toBeNull();
      expect(value?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('revalidates only persisted page restorations and never leaves old balances during retry', async () => {
    const { fixture, page, http, request } = render();
    const show = (persisted: boolean) => {
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted }));
      fixture.detectChanges();
    };
    show(false);
    http.expectNone('/api/party');
    request.flush(partyFixture);
    await fixture.whenStable();
    expect(page.textContent).toContain('73 de oro');
    show(false);
    http.expectNone('/api/party');

    show(true);
    expect(page.querySelector('[role=status]')?.textContent).toContain('Cargando grupo');
    expect(page.querySelector('.summary,article')).toBeNull();
    http.expectOne('/api/party').error(new ProgressEvent('error'));
    await fixture.whenStable();
    expect(page.querySelector('[role=alert]')).toBeTruthy();
    expect(page.querySelector('.summary,article')).toBeNull();
    const retry = page.querySelector('button');
    retry?.click();
    retry?.click();
    http.expectOne('/api/party').flush({ ...partyFixture, gold: 98 });
    await fixture.whenStable();
    expect(page.textContent).toContain('98 de oro');
    expect(page.querySelector('[role=alert]')).toBeNull();
    fixture.destroy();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    http.expectNone('/api/party');
  });

  it('refetches from an empty view on component recreation as on a full reload', async () => {
    const first = render();
    first.request.flush(partyFixture);
    await first.fixture.whenStable();
    first.fixture.destroy();

    const next = render();
    expect(next.page.querySelector('.summary,article')).toBeNull();
    next.request.flush({
      ...partyFixture,
      gold: 100,
      characters: [heroFixture(1, 400, 'cleric')],
    });
    await next.fixture.whenStable();
    expect(next.page.textContent).toContain('100 de oro');
    expect(next.page.querySelector('.experience dd')?.textContent.trim()).toBe('400');
    expect(next.page.querySelector('.class-line')?.textContent).toContain('Nivel 1');
    expect(next.page.querySelector('.milestone')?.textContent).toContain(
      'Subida de nivel pendiente',
    );
    expect(next.page.querySelector('.stats dd')?.textContent.trim()).toBe('10');
    expect(next.page.querySelector('.capacity')?.textContent).toContain('2 espacios de nivel 1');
    expect(next.page.querySelector('[role=progressbar],progress')).toBeNull();
    expect(next.page.textContent).not.toMatch(/Faltan 0 XP|400\s*\/\s*300|Nivel máximo/);
  });

  it('displays independent progress and capacities for active characters and reserves', async () => {
    const { fixture, page, request } = render();
    request.flush({
      ...partyFixture,
      characters: [
        heroFixture(1, 100),
        {
          ...heroFixture(2, 400, 'cleric'),
          isProtagonist: false,
          name: 'Lyra',
          id: 'b',
          partySlot: 1,
        },
        {
          ...heroFixture(1, 299, 'wizard'),
          isProtagonist: false,
          name: 'Aldren',
          id: 'c',
          partySlot: null,
        },
      ],
    });
    await fixture.whenStable();
    const [fighter, cleric, wizard] = page.querySelectorAll('article');
    expect(fighter.querySelector('.capacity')).toBeNull();
    expect(fighter.textContent).toContain('Faltan 200 XP para el nivel 2');
    expect(cleric.querySelector('.capacity')?.textContent).toBe('Máximo de 3 espacios de nivel 1');
    expect(cleric.textContent).toContain('Nivel máximo disponible alcanzado');
    expect(cleric.querySelector('[role=progressbar]')).toBeNull();
    expect(wizard.querySelector('.capacity')?.textContent).toBe('Máximo de 2 espacios de nivel 1');
    expect(wizard.textContent).toContain('Falta 1 XP para el nivel 2');
    expect(wizard.querySelector('[role=progressbar]')?.getAttribute('aria-label')).toContain(
      'Aldren',
    );
    expect(page.querySelectorAll('[role=progressbar]')).toHaveLength(2);
  });

  it('hides an inconsistent response until a valid retry supplies fresh progress', async () => {
    const { fixture, page, request, http } = render();
    const hero = heroFixture(1, 200);
    request.flush({
      ...partyFixture,
      characters: [{ ...hero, progression: { ...hero.progression, nextLevelExperience: 0 } }],
    });
    await fixture.whenStable();
    expect(page.querySelector('[role=alert]')).toBeTruthy();
    expect(page.querySelector('.summary,article,[role=progressbar]')).toBeNull();
    page.querySelector('button')?.click();
    http
      .expectOne({ method: 'GET', url: '/api/party' })
      .flush({ ...partyFixture, characters: [hero] });
    await fixture.whenStable();
    expect(page.querySelector('[role=alert]')).toBeNull();
    expect(page.textContent).toContain('Faltan 100 XP para el nivel 2');
  });

  it('preserves active order and places reserves and unknown classes in the correct section', async () => {
    const { fixture, page, request } = render();
    const companion = { ...characterFixture, isProtagonist: false, partySlot: null };
    request.flush({
      ...partyFixture,
      characters: [
        characterFixture,
        { ...companion, id: 'a', name: 'Alba', classId: 'cleric', partySlot: 4 },
        { ...companion, id: 'b', name: 'Biel', classId: 'wizard' },
        { ...companion, id: 'c', name: 'Cora', classId: 'unknown-id' },
      ],
    });
    await fixture.whenStable();
    const [active, reserve] = page.querySelectorAll('section');
    expect(page.textContent).toContain('2 activos');
    expect(Array.from(active.querySelectorAll('h3'), (h) => h.textContent)).toEqual([
      'Vera',
      'Alba',
    ]);
    expect(active.textContent).toContain('Clérigo');
    expect(reserve.querySelector('h2')?.textContent).toBe('En reserva');
    expect(reserve.textContent).toContain('Mago');
    expect(reserve.textContent).toContain('Clase desconocida');
    expect(reserve.textContent).not.toMatch(/Posición|Protagonista|unknown-id/);
  });

  it('keeps the summary visible when the party is empty', async () => {
    const { fixture, page, request } = render();
    request.flush({ ...partyFixture, characters: [] });
    await fixture.whenStable();
    expect(page.textContent).toContain(partyFixture.name);
    expect(page.textContent).toContain('0 activos');
    expect(page.textContent).toContain('todavía no contiene personajes');
    expect(page.querySelector('article')).toBeNull();
    expect(page.textContent).not.toContain('En reserva');
  });

  it.each([
    [404, 'DEV_USER_NOT_FOUND', 'datos iniciales'],
    [404, 'PARTY_NOT_FOUND', 'no tienes un grupo'],
    [403, 'DEV_ACCESS_DISABLED', 'solo está disponible en desarrollo'],
    [503, 'DATABASE_UNAVAILABLE', 'no están disponibles'],
  ] as const)('shows a safe message for HTTP %i with %s', async (status, code, message) => {
    const { fixture, page, request } = render();
    request.flush({ code, message: 'Internal details' }, { status, statusText: 'Error' });
    await fixture.whenStable();
    expect(page.querySelector('[role="alert"]')?.textContent).toContain(message);
    expect(page.textContent).not.toContain('Internal details');
    expect(page.querySelector('a')?.getAttribute('href')).toBe('/');
    expect(page.querySelector('article')).toBeNull();
  });

  it('allows a retry after an outage without leaving an error or creating duplicate requests', async () => {
    const { fixture, page, request, http } = render();
    request.flush(null, { status: 502, statusText: 'Bad Gateway' });
    await fixture.whenStable();
    expect(page.querySelector('button')?.textContent).toBe('Reintentar');
    page.querySelector('button')?.click();
    fixture.detectChanges();
    expect(page.textContent).toContain('Cargando grupo');
    http.expectOne('/api/party').flush(partyFixture);
    await fixture.whenStable();
    expect(page.querySelector('[role="alert"]')).toBeNull();
    expect(page.textContent).toContain('Vera');
  });
});
