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
import { decisionSlot, reserveDecision } from '../../state/pending-decision';
import { CampaignDetailStore } from '../../state/campaign-detail.store';
import {
  alarmFixture,
  checkpointFixture,
  detailFixture,
  historicalFixture,
  inactiveFixture,
  infirmaryFixture,
  receiptFixture,
  rescueFixture,
  testimonyFixture,
} from '../../testing/campaign.fixture';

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
    vi.unstubAllGlobals();
    sessionStorage.removeItem(decisionSlot(a));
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
        ...historicalFixture.party.characters[0],
        ...heroFixture(1, 120, classId),
        id: historicalFixture.currentProtagonistId,
        name,
      };
      await harness.navigateByUrl(path + historicalFixture.campaignRunId);
      request(historicalFixture.campaignRunId).flush({
        ...historicalFixture,
        party: { ...historicalFixture.party, characters: [character] },
      });
      const root = page();
      expect(root.querySelector('h1')?.textContent).toContain(historicalFixture.title);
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

  async function render(run: CampaignDetail) {
    await harness.navigateByUrl(path + run.campaignRunId);
    request(run.campaignRunId).flush(run);
    return page();
  }

  it('keeps the initial scene passive, in server order and outside the announcement region', async () => {
    const root = await render(detailFixture);
    const title = root.querySelector('h1')!;
    expect(title.textContent).toBe('La crecida');
    expect(document.activeElement).not.toBe(title);
    expect(root.querySelector('.identity')?.textContent).toContain(detailFixture.title);
    expect(Array.from(root.querySelectorAll('.prose p'), (p) => p.textContent)).toEqual(
      detailFixture.narrative!.paragraphs,
    );
    expect(root.querySelector('.recap')).toBeNull();
    expect(root.querySelectorAll('.choices button')).toHaveLength(1);
    expect(root.querySelector('.choices button')?.textContent).toContain('Acercarse a la esclusa');
    expect(root.querySelector('[aria-live="polite"]')?.textContent).toContain('Partida guardada');
    expect(root.querySelector('[aria-live] .prose, [aria-live] app-character-card')).toBeNull();
    http.expectNone(() => true);
  });

  it('identifies the blocked option by its literal label and associated reason', async () => {
    const root = await render(rescueFixture);
    const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('.choices button'));
    expect(buttons.map((b) => b.querySelector('span')?.textContent)).toEqual([
      'Escuchar a la barquera',
      'Escuchar a los vigías',
      'Atender a los heridos',
    ]);
    const locked = buttons[1];
    expect(locked.getAttribute('aria-disabled')).toBe('true');
    expect(locked.disabled).toBe(false);
    expect(locked.tabIndex).toBe(0);
    const reason = root.querySelector('#' + locked.getAttribute('aria-describedby'));
    expect(reason?.textContent).toBe('Los vigías siguen buscando vecinos en el barrio');
    expect(root.querySelector('.prose')?.textContent).toContain(
      'Los vigías siguen buscando vecinos en el barrio.',
    );
    locked.click();
    http.expectNone(() => true);
  });

  it('renders only the choices present after the alarm, with no hidden option or reason', async () => {
    const root = await render(alarmFixture);
    expect(
      Array.from(root.querySelectorAll('.choices button'), (b) => b.textContent?.trim()),
    ).toEqual(['Escuchar a los vigías', 'Atender a los heridos']);
    expect(root.textContent).not.toContain('Escuchar a la barquera');
    expect(root.querySelector('.choices [aria-describedby]')).toBeNull();
  });

  it('leaves the inline chronicle closed during play and accepts a manual toggle', async () => {
    const root = await render(rescueFixture);
    const journal = root.querySelector<HTMLDetailsElement>('.recap')!;
    expect(journal.open).toBe(false);
    journal.querySelector('summary')!.click();
    page();
    expect(journal.open).toBe(true);
    expect(journal.querySelectorAll('li')).toHaveLength(1);
    expect(journal.querySelector('li')?.textContent).toBe(rescueFixture.narrative!.recap[0].text);
  });

  it('shows the checkpoint consequence and the ordered, initially open chronicle with no fake next step', async () => {
    const root = await render(checkpointFixture);
    expect(root.querySelector('.milestone')?.textContent).toBe(
      'Fin del tramo disponible. Tu partida seguirá guardada en el refugio',
    );
    expect(root.querySelector('h1')?.textContent).toBe(checkpointFixture.narrative!.title);
    expect(root.querySelector('.prose p:last-child')?.textContent).toBe(
      checkpointFixture.narrative!.paragraphs.at(-1),
    );
    expect(root.querySelector('.choices, button')).toBeNull();
    expect(root.querySelector('a[href="/campaigns"]')).toBeTruthy();
    expect(root.querySelector('app-character-card')).toBeTruthy();
    const journal = root.querySelector<HTMLDetailsElement>('.recap')!;
    expect(journal.open).toBe(true);
    expect(Array.from(journal.querySelectorAll('li'), (li) => li.textContent)).toEqual(
      checkpointFixture.narrative!.recap.map((entry) => entry.text),
    );
    journal.querySelector('summary')!.click();
    page();
    expect(journal.open).toBe(false);
  });

  it('allows opening an independent new game from an active historical run without cloning or posting', async () => {
    const root = await render(historicalFixture);
    expect(root.textContent).toContain(
      'Esta partida pertenece a la edición 1.0.0 y se conserva en modo de lectura',
    );
    expect(root.querySelector('a[href="/campaigns/new"]')?.textContent?.trim()).toBe(
      'Crear una partida nueva',
    );
    expect(root.querySelector('a[href="/campaigns"]')).toBeTruthy();
    expect(root.querySelector('.choices, .recap, button')).toBeNull();
    http.expectNone(() => true);
  });

  it('keeps an inactive run readable without inventing a protagonist or choices', async () => {
    const root = await render(inactiveFixture);
    expect(root.textContent).toContain('Sucesión pendiente');
    expect(root.textContent).toContain('no tiene protagonista');
    expect(root.querySelector('app-character-card, button')).toBeNull();
    expect(root.querySelectorAll('.prose p')).toHaveLength(1);
  });

  it('respects manual sheet expansion across breakpoint changes and keeps just one card', async () => {
    const media = Object.assign(new EventTarget(), { matches: true });
    vi.stubGlobal('matchMedia', () => media);
    const root = await render(detailFixture);
    const sheet = root.querySelector<HTMLDetailsElement>('.hero')!;
    expect(sheet.open).toBe(false);
    expect(sheet.querySelector('summary')?.textContent).toContain('Dario · Guerrero');
    const card = sheet.querySelector('app-character-card');
    sheet.querySelector('summary')!.click();
    sheet.dispatchEvent(new Event('toggle'));
    for (const matches of [false, true]) {
      media.dispatchEvent(Object.assign(new Event('change'), { matches }));
      page();
      expect(sheet.open).toBe(true);
      expect(root.querySelectorAll('app-character-card')).toHaveLength(1);
      expect(sheet.querySelector('app-character-card')).toBe(card);
    }
  });

  function action(label: string) {
    const button = Array.from(page().querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === label,
    );
    if (!button) throw new Error('Missing button ' + label);
    return button;
  }

  function decision() {
    return http.expectOne({ method: 'POST', url: endpoint + a + '/decisions' });
  }

  const aid = 'Atender a los heridos';
  const retryPending = 'Reintentar la decisión pendiente';
  const discard = 'Descartar el seguimiento y actualizar';
  const pending = () => reserveDecision(a, { expectedVersion: 3, choiceId: 'aid-wounded' });

  it('keeps focus and button identity through the POST and GET and then focuses the new scene', async () => {
    const root = await render(rescueFixture);
    const button = action(aid);
    const live = root.querySelector('[aria-live="polite"]');
    expect(button.getAttribute('aria-disabled')).toBe('false');
    button.focus();
    button.click();
    button.click();
    expect(action(aid)).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(button.disabled).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    for (const choice of root.querySelectorAll('.choices button')) {
      expect(choice.getAttribute('aria-disabled')).toBe('true');
    }
    expect(live?.textContent).toContain('Guardando');
    expect(root.querySelector('.recovery')).toBeNull();
    decision().flush(receiptFixture);
    expect(action(aid)).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(live?.textContent).toContain('Actualizando');
    button.click();
    request(a).flush(infirmaryFixture);
    expect(page().querySelector('[aria-live="polite"]')).toBe(live);
    expect(document.activeElement).toBe(root.querySelector('h1'));
    expect(document.activeElement?.textContent).toBe('La enfermería');
  });

  it('respects intentional focus movement while waiting for the response', async () => {
    const root = await render(rescueFixture);
    const button = action(aid);
    button.focus();
    button.click();
    const back = root.querySelector('a')!;
    back.focus();
    decision().flush(receiptFixture);
    request(a).flush(infirmaryFixture);
    page();
    expect(document.activeElement).toBe(back);
  });

  it('rejects repeated Enter and mouse clicks on a replacement button while allowing a fresh activation', async () => {
    await render(rescueFixture);
    action(aid).click();
    decision().flush(receiptFixture);
    request(a).flush(infirmaryFixture);
    const next = action('Asegurar la puerta');
    next.dispatchEvent(new MouseEvent('click', { detail: 2 }));
    next.dispatchEvent(new MouseEvent('mousedown', { detail: 2 }));
    next.dispatchEvent(new MouseEvent('click', { detail: 1 }));
    const repeat = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true });
    next.dispatchEvent(repeat);
    expect(repeat.defaultPrevented).toBe(true);
    next.click();
    http.expectNone(() => true);
    next.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    next.dispatchEvent(new MouseEvent('click', { detail: 0 }));
    const post = decision();
    expect(post.request.body).toEqual({ expectedVersion: 4, choiceId: 'secure-after-aid' });
    post.error(new ProgressEvent('error'));
  });

  it('invalidates a press when the revision changes before its click', async () => {
    await render(rescueFixture);
    action(aid).dispatchEvent(new Event('pointerdown'));
    const store = harness.routeDebugElement!.injector.get(CampaignDetailStore);
    store.refresh();
    request(a).flush(infirmaryFixture);
    const next = action('Asegurar la puerta');
    next.dispatchEvent(new MouseEvent('click', { detail: 1 }));
    http.expectNone(() => true);
    next.dispatchEvent(new Event('pointerdown'));
    next.dispatchEvent(new MouseEvent('click', { detail: 1 }));
    decision().error(new ProgressEvent('error'));
  });

  it('cancels inline discard with Escape and asks for a fresh read after deliberate discard', async () => {
    const intent = pending()!;
    const root = await render(rescueFixture);
    expect(root.textContent).toContain('Queda una decisión por confirmar');
    expect(action(aid).getAttribute('aria-disabled')).toBe('true');
    action(aid).click();
    action(discard).click();
    const keep = action('Seguir pendiente');
    expect(document.activeElement).toBe(keep);
    expect(root.textContent).toContain('La solicitud anterior aún podría guardarse');
    keep.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(action(discard)).toBe(document.activeElement);
    expect(sessionStorage.getItem(decisionSlot(a))).toBe(JSON.stringify(intent));
    http.expectNone(() => true);
    action(discard).click();
    const remove = action('Descartar y actualizar');
    remove.focus();
    remove.click();
    expect(sessionStorage.getItem(decisionSlot(a))).toBeNull();
    expect(action(aid).getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(root.querySelector('[role=status]'));
    request(a).flush(rescueFixture);
    expect(action(aid).getAttribute('aria-disabled')).toBe('false');
    expect(root.querySelector('.recovery')).toBeNull();
    http.expectNone(() => true);
  });

  it('retains the recovery controls on an advanced GET and replays without refocusing the unchanged checkpoint', async () => {
    const intent = pending()!;
    const root = await render(rescueFixture);
    action('Actualizar partida').click();
    expect(page().querySelector('.recovery')?.textContent).toContain('por confirmar');
    expect(action(retryPending).getAttribute('aria-disabled')).toBe('true');
    request(a).flush(checkpointFixture);
    const replay = action(retryPending);
    const title = root.querySelector('h1');
    expect(title?.textContent).toBe(checkpointFixture.narrative!.title);
    expect(document.activeElement).not.toBe(title);
    replay.focus();
    replay.click();
    const post = decision();
    expect(post.request.headers.get('Idempotency-Key')).toBe(intent.requestKey);
    expect(post.request.body).toEqual(intent.payload);
    expect(action(retryPending)).toBe(replay);
    post.flush(receiptFixture);
    expect(action(retryPending)).toBe(replay);
    expect(document.activeElement).toBe(replay);
    expect(root.querySelector('.recovery')?.textContent).toContain('Tu elección se guardó');
    expect(root.querySelector('.recovery')?.textContent).not.toContain('por confirmar');
    expect(title?.textContent).toBe(checkpointFixture.narrative!.title);
    request(a).flush(checkpointFixture);
    expect(page().querySelector('.recovery')).toBeNull();
    expect(document.activeElement).not.toBe(title);
    expect(root.querySelectorAll('.recap li')).toHaveLength(2);
    expect(root.querySelector('.choices')).toBeNull();
  });

  async function startReplay() {
    pending();
    const root = await render(rescueFixture);
    const replay = action(retryPending);
    replay.focus();
    replay.click();
    page();
    return { root, replay, post: decision() };
  }

  it.each([
    [200, null, 'Tu elección se guardó. Actualizando la escena…', infirmaryFixture],
    [
      409,
      'CAMPAIGN_VERSION_CONFLICT',
      'La partida ha avanzado. Actualizando la escena…',
      testimonyFixture,
    ],
    [
      422,
      'CHOICE_NOT_AVAILABLE',
      'Esa elección ya no está disponible. Actualizando la escena…',
      testimonyFixture,
    ],
  ] as const)(
    'announces replay HTTP %i while waiting for the authoritative scene, keeping the focused button',
    async (status, code, message, next) => {
      const { root, replay, post } = await startReplay();
      const live = root.querySelector('[role=status][aria-live=polite]')!;
      const panel = root.querySelector('.recovery')!;
      expect(panel.textContent).toContain('Comprobando tu decisión…');
      expect(live.textContent).toContain('Comprobando tu decisión…');
      expect(action(retryPending)).toBe(replay);
      expect(document.activeElement).toBe(replay);
      if (code) post.flush({ code, message: 'private' }, { status, statusText: 'Error' });
      else post.flush(receiptFixture);
      const get = request(a);
      expect(page().querySelector('.recovery')).toBe(panel);
      expect(panel.textContent).toContain(message);
      expect(live.textContent).toContain(message);
      expect(root.textContent).not.toMatch(/por confirmar|Puede que ya|Hemos actualizado|private/);
      expect(root.querySelector('[role=alert]')).toBeNull();
      expect(action(retryPending)).toBe(replay);
      expect(document.activeElement).toBe(replay);
      expect(replay.getAttribute('aria-disabled')).toBe('true');
      expect(replay.disabled).toBe(false);
      expect(sessionStorage.getItem(decisionSlot(a))).toBeNull();
      for (const button of [replay, action(discard), action('Actualizar partida'), action(aid)]) {
        expect(button.getAttribute('aria-disabled')).toBe('true');
        button.click();
      }
      expect(page().querySelector('#question')).toBeNull();
      expect(document.activeElement).toBe(replay);
      http.expectNone(() => true);
      get.flush(next);
      expect(page().querySelector('.recovery')).toBeNull();
      expect(document.activeElement).toBe(root.querySelector('h1'));
      expect(document.activeElement?.textContent).toBe(next.narrative!.title);
      expect(action('Asegurar la puerta').getAttribute('aria-disabled')).toBe('false');
      expect(root.textContent).not.toContain('Actualizando');
      if (code) {
        expect(root.textContent).toContain('Hemos actualizado la escena');
        expect(live.textContent).not.toContain('Partida guardada');
      }
    },
  );

  it('focuses the rejection notice when the current title has already been presented', async () => {
    const { root, post } = await startReplay();
    post.flush(
      { code: 'CHOICE_NOT_AVAILABLE', message: 'private' },
      { status: 422, statusText: 'Error' },
    );
    page();
    request(a).flush(rescueFixture);
    expect(page().querySelector('[role=status]')?.textContent.trim()).toBe('');
    expect(document.activeElement).toBe(root.querySelector('[role=alert]'));
    expect(document.activeElement?.textContent).toContain('Esa elección ya no está disponible');
  });

  it('respects intentional focus movement while waiting for the replay GET', async () => {
    const { root, post } = await startReplay();
    post.flush(receiptFixture);
    const back = page().querySelector('a')!;
    back.focus();
    request(a).flush(infirmaryFixture);
    expect(page().querySelector('h1')?.textContent).toBe('La enfermería');
    expect(root.querySelector('.recovery')).toBeNull();
    expect(document.activeElement).toBe(back);
  });

  it('keeps the replay receipt conclusive if its GET fails and offers a read only', async () => {
    const { root, post } = await startReplay();
    post.flush(receiptFixture);
    page();
    request(a).error(new ProgressEvent('error'));
    const failure = page().querySelector('[role=alert]');
    expect(failure?.textContent).toContain('Tu elección se guardó. No se pudo cargar la escena.');
    expect(document.activeElement).toBe(failure);
    expect(root.querySelector('.recovery')).toBeNull();
    expect(root.textContent).not.toMatch(/por confirmar|Actualizando/);
    expect(action(aid).getAttribute('aria-disabled')).toBe('true');
    action('Volver a cargar la escena').click();
    request(a).flush(infirmaryFixture);
    expect(page().querySelector('h1')?.textContent).toBe('La enfermería');
    http.expectNone(() => true);
  });

  it('prioritizes failed cleanup without replacing the focused replay during the GET', async () => {
    const { root, replay, post } = await startReplay();
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => {
      throw new Error();
    });
    post.flush(receiptFixture);
    const get = request(a);
    expect(page().querySelector('.recovery')?.textContent).toContain('Solicitud resuelta');
    expect(root.textContent).toContain('no se pudo retirar');
    expect(action(retryPending)).toBe(replay);
    expect(document.activeElement).toBe(replay);
    expect(replay.getAttribute('aria-disabled')).toBe('true');
    replay.click();
    get.flush(infirmaryFixture);
    expect(action('Reintentar limpieza').getAttribute('aria-disabled')).toBe('false');
    expect(root.textContent).not.toContain(retryPending);
    expect(action('Asegurar la puerta').getAttribute('aria-disabled')).toBe('true');
    http.expectNone(() => true);
  });

  function replacePending() {
    const replacement = JSON.stringify({
      formatVersion: 1,
      campaignRunId: a,
      requestKey: crypto.randomUUID(),
      payload: { expectedVersion: 4, choiceId: 'secure-after-aid' },
    });
    sessionStorage.setItem(decisionSlot(a), replacement);
    return replacement;
  }

  it('keeps focus while checking a replacement and never presents it as resolved', async () => {
    const { root, replay, post } = await startReplay();
    const replacement = replacePending();
    post.flush(receiptFixture);
    const get = request(a);
    expect(action(retryPending)).toBe(replay);
    expect(document.activeElement).toBe(replay);
    expect(replay.getAttribute('aria-disabled')).toBe('true');
    expect(root.textContent).not.toMatch(/Solicitud resuelta|no se pudo retirar/);
    replay.click();
    get.flush(infirmaryFixture);
    expect(action(retryPending).getAttribute('aria-disabled')).toBe('false');
    expect(root.querySelector('.recovery')?.textContent).toContain('por confirmar');
    expect(action('Asegurar la puerta').getAttribute('aria-disabled')).toBe('true');
    expect(sessionStorage.getItem(decisionSlot(a))).toBe(replacement);
    http.expectNone(() => true);
  });

  it.each([
    [403, 'DEV_ACCESS_DISABLED'],
    [404, 'CAMPAIGN_RUN_NOT_FOUND'],
  ] as const)('isolates a replacement after losing access with HTTP %i', async (status, code) => {
    const { root, post } = await startReplay();
    const replacement = replacePending();
    post.flush({ code, message: 'private' }, { status, statusText: 'Error' });
    expect(page().querySelector('.recovery, .prose, .choices, app-character-card')).toBeNull();
    expect(document.activeElement).toBe(root.querySelector('[role=alert]'));
    expect(sessionStorage.getItem(decisionSlot(a))).toBe(replacement);
    http.expectNone(() => true);
  });

  it('retires the previous conflict notice as soon as the next choice is submitted', async () => {
    await render(rescueFixture);
    action(aid).click();
    decision().flush(
      { code: 'CHOICE_NOT_AVAILABLE', message: 'private' },
      { status: 422, statusText: 'Error' },
    );
    request(a).flush(rescueFixture);
    expect(page().textContent).toContain('Esa elección ya no está disponible');
    action(aid).click();
    const post = decision();
    expect(page().textContent).not.toContain('Esa elección ya no está disponible');
    post.flush(receiptFixture);
    expect(page().textContent).not.toContain('Esa elección ya no está disponible');
    request(a).flush(infirmaryFixture);
  });

  it('offers only a read after losing the GET for a confirmed decision', async () => {
    await render(rescueFixture);
    action(aid).click();
    decision().flush(receiptFixture);
    request(a).error(new ProgressEvent('error'));
    expect(page().querySelector('[role=alert]')?.textContent).toContain(
      'Tu elección se guardó. No se pudo cargar la escena',
    );
    expect(page().querySelector('.recovery')).toBeNull();
    action('Volver a cargar la escena').click();
    request(a).flush(infirmaryFixture);
    expect(page().querySelector('h1')?.textContent).toBe('La enfermería');
    http.expectNone(() => true);
  });

  it('reports the conflict before announcing the completed refresh', async () => {
    await render(rescueFixture);
    action(aid).click();
    decision().flush(
      { code: 'CAMPAIGN_VERSION_CONFLICT', message: 'private' },
      { status: 409, statusText: 'Conflict' },
    );
    expect(page().textContent).toContain('La partida avanzó en otra solicitud');
    expect(page().textContent).not.toContain('Hemos actualizado');
    expect(action(aid).getAttribute('aria-disabled')).toBe('true');
    request(a).flush(infirmaryFixture);
    expect(page().textContent).toContain('Hemos actualizado la escena');
    expect(page().textContent).not.toContain('private');
  });

  it('keeps only safe recovery after losing ownership during replay', async () => {
    pending();
    const root = await render(rescueFixture);
    const replay = action(retryPending);
    replay.focus();
    replay.click();
    decision().flush(
      { code: 'CAMPAIGN_RUN_NOT_FOUND', message: 'private' },
      { status: 404, statusText: 'Error' },
    );
    expect(page().querySelector('app-character-card, .prose, .choices, .resolve')).toBeNull();
    expect(page().textContent).not.toContain('Dario');
    expect(document.activeElement).toBe(root.querySelector('[role=alert]'));
    expect(action(discard)).toBeTruthy();
    expect(sessionStorage.getItem(decisionSlot(a))).not.toBeNull();
  });

  it('never sends a malformed local entry and requires confirmation to remove it', async () => {
    sessionStorage.setItem(decisionSlot(a), '{');
    await render(detailFixture);
    expect(page().querySelector('.recovery')?.textContent).toContain('No se puede leer');
    expect(page().querySelector('.resolve')).toBeNull();
    action(discard).click();
    action('Seguir pendiente').click();
    expect(sessionStorage.getItem(decisionSlot(a))).toBe('{');
    http.expectNone(() => true);
  });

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
    [400, 'INVALID_CAMPAIGN_RUN_ID', 'enlace', false],
    [403, 'DEV_ACCESS_DISABLED', 'desarrollo', false],
    [404, 'CAMPAIGN_RUN_NOT_FOUND', 'No se encontró', false],
    [500, 'CAMPAIGN_STATE_INCONSISTENT', 'servidor', true],
    [503, 'DATABASE_UNAVAILABLE', 'no están disponibles', true],
  ] as const)('renders a safe error for HTTP %i', async (status, code, message, retry) => {
    await harness.navigateByUrl(path + a);
    request(a).flush({ code, message: 'private' }, { status, statusText: 'Error' });
    expect(page().querySelector('[role=alert]')?.textContent).toContain(message);
    expect(page().textContent).not.toContain('private');
    expect(!!page().querySelector('button')).toBe(retry);
    expect(page().querySelector('a[href="/campaigns"]')).toBeTruthy();
    expect(page().querySelector('article')).toBeNull();
  });
});
