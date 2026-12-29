import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  encounterFixture,
  RUN_ID,
  runFixture,
} from '../../../adventures/testing/adventure.fixture';
import type { CombatResponse } from '../../models/combat.model';
import {
  COMBAT_ID,
  combatFixture,
  finishedFixture,
  wizardFixture,
} from '../../testing/combat.fixture';
import { CombatPage } from './combat-page';

const url = '/api/combats/' + COMBAT_ID;
const submit = url + '/actions';
const abandon = '/api/adventure-runs/' + RUN_ID + '/abandon';

describe('CombatPage interaction', () => {
  let harness: RouterTestingHarness;
  let http: HttpTestingController;
  let page: HTMLElement;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'combat', component: CombatPage }]),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create('/combat?id=' + COMBAT_ID);
    const element = harness.routeNativeElement;
    if (!element) throw new Error('Expected the combat page');
    page = element;
  });
  afterEach(() => http.verify());

  function show(response = combatFixture()) {
    http.expectOne(url).flush(response);
    harness.detectChanges();
  }
  function find(selector: string) {
    const element = page.querySelector<HTMLElement>(selector);
    if (!element) throw new Error('Missing element ' + selector);
    return element;
  }
  function click(selector: string) {
    const el = find(selector);
    el.focus();
    el.click();
    harness.detectChanges();
    return el;
  }
  function labels(selector: string) {
    return Array.from(page.querySelectorAll(selector), (el) => el.textContent.trim());
  }

  function adventureVictory(): CombatResponse {
    const finished = finishedFixture('VICTORY');
    return {
      ...encounterFixture().combat,
      version: 6,
      status: finished.status,
      state: finished.state,
      availableActions: [],
      events: [],
      runPhase: 'BETWEEN_ENCOUNTERS',
    };
  }

  it('distinguishes the chief from another goblin by identity and displays the carried party', () => {
    const { combat } = encounterFixture(1);
    const e1 = combat.state.combatants['e1'];
    const e2 = combat.state.combatants['e2'];
    const combatants = {
      ...combat.state.combatants,
      e1: { ...e2, name: 'Guardia', id: 'e1' },
      e2: { ...e1, name: 'Guardia', id: 'e2' },
    };
    show({ ...combat, combatId: COMBAT_ID, events: [], state: { ...combat.state, combatants } });
    expect(find('header').textContent).toContain(combat.adventureName);
    expect(find('header').textContent).toContain('Encuentro 2 de 2');
    expect(find('h1').textContent).toContain(combat.encounter.name);
    for (const selector of ['.field', 'app-initiative-bar']) {
      expect(find(selector + ' img[src="combat/goblin.svg"]')).toBeTruthy();
      expect(find(selector + ' img[src="combat/goblin-chief.svg"]')).toBeTruthy();
      expect(find(selector).textContent).toContain('Jefe enemigo');
    }
    expect(labels('.field [data-tone=enemy] .role')).toEqual(['Enemigo', 'Jefe enemigo']);
    expect(find('[aria-label="Vida de Dario"]').getAttribute('aria-valuenow')).toBe('6');
    expect(find('[aria-label="Vida de Aldren"]').getAttribute('aria-valuenow')).toBe('1');
    expect(find('[data-tone=cleric] app-resource-counter').textContent).toContain('1/2');
    expect(find('[data-tone=wizard] app-resource-counter').textContent).toContain('0/2');
  });

  it('cancels the abandonment dialog with Escape and keeps the originating button focused', () => {
    show();
    const trigger = click('.retire');
    expect(document.activeElement).toBe(find('dialog .keep'));
    find('dialog .keep').dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    );
    harness.detectChanges();
    expect(document.activeElement).toBe(trigger);
    expect(page.querySelector('dialog')).toBeNull();
    expect(find('.ability')).toBeTruthy();
    http.expectNone((req) => req.method === 'POST');
  });

  it('waits for confirmation, submits the actual version once and returns to adventures on abandonment', () => {
    show({ ...encounterFixture().combat, version: 5, events: [] });
    click('.retire');
    http.expectNone(abandon);
    const confirm = find('dialog .abandon');
    confirm.click();
    confirm.click();
    harness.detectChanges();
    expect(page.querySelector('dialog,.retire,.ability,.confirm')).toBeNull();
    expect(page.textContent).toContain('Abandonando');
    const request = http.expectOne({ method: 'POST', url: abandon });
    expect(request.request.body).toEqual({
      expectedLastCombatId: COMBAT_ID,
      expectedCombatVersion: 5,
    });
    const closed = runFixture('ABANDONED');
    request.flush({ ...closed, lastCombat: { ...closed.lastCombat, version: 6 } });
    harness.detectChanges();
    expect(find('app-combat-result h2').textContent).toBe('Aventura abandonada');
    expect(find('app-combat-result a').getAttribute('href')).toBe('/adventures');
    expect(
      page.querySelector('.retire,.ability,.end-turn,.active,app-combat-result button'),
    ).toBeNull();
    expect(page.textContent).not.toContain('Derrota');
    expect(document.activeElement).toBe(find('app-combat-result a'));
  });

  it('treats a recovered abandoned training as terminal even if the snapshot awaits an action', () => {
    const training = combatFixture();
    show({
      ...training,
      status: 'ABANDONED',
      runPhase: 'ABANDONED',
      state: { ...training.state, activeCombatantId: null },
      availableActions: [],
    });
    expect(find('[aria-live=polite]').textContent).toContain('Aventura abandonada');
    expect(find('app-combat-result a').getAttribute('href')).toBe('/adventures');
    expect(page.querySelector('.retire,.ability,.end-turn,app-combat-result button')).toBeNull();
    expect(page.textContent).not.toContain('Iniciar otro combate');
  });

  it('withholds the transition and live result until the intermediate victory is fully shown', () => {
    show({ ...encounterFixture().combat, events: [] });
    click('.ability');
    click('.valid');
    expect(page.querySelector('.retire')).toBeNull();
    const result = adventureVictory();
    result.events = [
      { type: 'COMBATANT_DEFEATED', targetId: 'e1' },
      { type: 'COMBAT_ENDED', outcome: 'VICTORY' },
    ];
    http.expectOne(submit).flush(result);
    harness.detectChanges();
    expect(page.textContent).not.toMatch(/Encuentro superado|Continuar aventura|Victoria/);
    expect(page.querySelector('a[href^="/adventures"],.retire,app-combat-result')).toBeNull();
    click('.skip');
    expect(find('app-combat-result h2').textContent).toBe('Encuentro superado');
    expect(find('[aria-live=polite]').textContent).toContain('Encuentro superado');
    const link = find('app-combat-result a');
    expect(link.getAttribute('href')).toBe('/adventures?run=' + RUN_ID);
    expect(link.textContent).toContain('Continuar aventura');
    expect(document.activeElement).toBe(link);
    expect(page.querySelector('app-combat-result button,.retire')).toBeNull();
    http.expectNone((req) => req.method === 'POST');
  });

  it.each(['IN_COMBAT', 'COMPLETED', 'FAILED', 'ABANDONED'] as const)(
    'does not offer stale continuation on a historical first victory when the run is %s',
    (runPhase) => {
      show({ ...adventureVictory(), runPhase, isLastCombat: runPhase === 'ABANDONED' });
      expect(find('app-combat-result h2').textContent).toBe('Encuentro superado');
      expect(find('app-combat-result a').getAttribute('href')).toBe('/adventures?run=' + RUN_ID);
      expect(page.querySelector('.retire,.ability,app-combat-result button')).toBeNull();
      expect(page.textContent).not.toMatch(/Continuar aventura|Iniciar otro combate/);
    },
  );

  it.each(['VICTORY', 'DEFEAT'] as const)(
    'links to the specific adventure result for %s instead of starting another training',
    (outcome) => {
      const { combat } = encounterFixture(1);
      const finished = finishedFixture(outcome);
      show({
        ...combat,
        combatId: COMBAT_ID,
        version: 2,
        state: finished.state,
        status: outcome,
        runPhase: finished.runPhase,
        availableActions: [],
        events: [],
      });
      expect(find('app-combat-result h2').textContent).toBe(
        outcome === 'VICTORY' ? 'Victoria' : 'Derrota',
      );
      expect(find('app-combat-result a').textContent).toContain('Ver resultado de aventura');
      expect(find('app-combat-result a').getAttribute('href')).toBe('/adventures?run=' + RUN_ID);
      expect(page.querySelector('.retire,app-combat-result button')).toBeNull();
    },
  );

  it('shows loading until the encounter arrives, with the original initiative, images and health', () => {
    expect(page.textContent).toContain('Consultando');
    expect(page.querySelector('.training')).toBeNull();
    const combat = combatFixture();
    combat.state.combatants['e2'].currentHp = 0;
    combat.state.combatants['p1'].effects = [
      {
        id: 'one',
        sourceId: 'p2',
        abilityId: 'protect',
        stat: 'ARMOR_CLASS',
        value: 2,
        remainingTurns: 1,
      },
    ];
    show(combat);
    expect(find('h1').textContent).toContain(combat.encounter.name);
    expect(labels('app-initiative-bar li span:nth-of-type(2)')).toEqual([
      'Lyra',
      'Goblin 1',
      'Aldren',
      'Dario',
      'Goblin 2',
    ]);
    expect(find('[aria-current=step]').textContent).toContain('Lyra');
    expect(labels('section[aria-label=Enemigos] strong')).toEqual(['Goblin 1', 'Goblin 2']);
    const active = find('.field .active');
    for (const text of ['Lyra', 'Clérigo', '10 / 10 HP', 'CA 15', '2/2']) {
      expect(active.textContent).toContain(text);
    }
    expect(find('.field .buff').textContent).toMatch(/Protección.*1 turno/);
    expect(find('.field .defeated').textContent).toContain('Caído');
    expect(find('li.defeated').textContent).toContain('Goblin 2');
    const hp = find('[aria-label="Vida de Dario"]');
    expect(hp.getAttribute('aria-valuenow')).toBe('5');
    expect(hp.getAttribute('aria-valuemax')).toBe('12');
    expect(find('.active img').getAttribute('src')).toBe('party/cleric.svg');
    expect(find('[data-tone=enemy] img').getAttribute('src')).toBe('combat/goblin.svg');
    expect(labels('.ability')).toEqual(['Espadazo', 'Curación', 'Protección']);
    expect(find('app-combat-header [aria-pressed=true]').textContent).toContain('×1');
  });
  it('keeps individual targets explicit and blocks a second click or a second choice before the response', () => {
    const combat = combatFixture({ version: 4 });
    combat.availableActions = combat.availableActions.filter(
      (a) => a.type === 'END_TURN' || a.targetIds.includes('e2'),
    );
    show(combat);
    click('.ability');
    expect(labels('.valid strong')).toEqual(['Goblin 2']);
    expect(find('.field button').hasAttribute('disabled')).toBe(true);
    http.expectNone(submit);
    const target = find('.valid');
    expect(target.hasAttribute('aria-pressed')).toBe(false);
    target.click();
    target.click();
    harness.detectChanges();
    const request = http.expectOne({ method: 'POST', url: submit });
    expect(request.request.body).toEqual({
      expectedVersion: 4,
      action: { type: 'USE_ABILITY', abilityId: 'sword-strike', targetIds: ['e2'] },
    });
    expect(find('.context').textContent).toContain('Resolviendo acción');
    expect(page.querySelector('.ability,.valid,.confirm,.skip')).toBeNull();
    expect(find('app-combat-header button').hasAttribute('disabled')).toBe(false);
    request.flush(wizardFixture({ version: 5 }));
    harness.detectChanges();
    expect(find('#turn').textContent).toContain('Aldren');
  });
  it('moves focus to legal targets, supports changing target, Escape and repeated-key protection', () => {
    show();
    const button = click('.ability:nth-child(2)');
    expect(document.activeElement).toBe(find('.valid'));
    expect(find('.valid').getAttribute('aria-pressed')).toBe('false');
    click('.valid');
    expect(find('#decision').textContent).toContain('Curación sobre Dario');
    expect(find('#description').textContent).toContain('1 espacio de nivel 1');
    expect(document.activeElement).toBe(find('.confirm'));
    click('.valid.active');
    expect(find('#decision').textContent).toContain('Curación sobre Lyra');
    expect(find('.valid.active').getAttribute('aria-pressed')).toBe('true');
    expect(find('.valid.active').textContent).toContain('Objetivo');
    expect(find('.valid:not(.active)').getAttribute('aria-pressed')).toBe('false');
    const repeat = new KeyboardEvent('keydown', {
      key: 'Enter',
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    find('.confirm').dispatchEvent(repeat);
    expect(repeat.defaultPrevented).toBe(true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    harness.detectChanges();
    expect(document.activeElement).toBe(button);
    expect(page.querySelector('.selected,.valid,.confirm')).toBeNull();
    http.expectNone(submit);
  });
  it('keeps only the selected spell pressed while focus moves to targets and clears it on Escape', () => {
    show(wizardFixture());
    expect(labels('.ability[aria-pressed=false]')).toEqual(['Proyectil ígneo', 'Explosión arcana']);
    const bolt = click('.ability');
    expect(document.activeElement).toBe(find('.valid'));
    expect(bolt.getAttribute('aria-pressed')).toBe('true');
    expect(labels('.ability[aria-pressed=false]')).toEqual(['Explosión arcana']);

    const blast = click('.ability[aria-pressed=false]');
    expect(document.activeElement).toBe(find('.confirm'));
    expect(bolt.getAttribute('aria-pressed')).toBe('false');
    expect(blast.getAttribute('aria-pressed')).toBe('true');
    expect(blast.getAttribute('aria-label')).toMatch(/Explosión arcana.*1 espacio de nivel 1/);
    expect(blast.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(page.querySelector('.valid')).toBeNull();
    expect(labels('.selected strong')).toEqual(['Goblin 1', 'Goblin 2']);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    harness.detectChanges();
    expect(document.activeElement).toBe(blast);
    expect(labels('.ability[aria-pressed=false]')).toEqual(['Proyectil ígneo', 'Explosión arcana']);
    expect(page.querySelector('.selected,.valid,.confirm')).toBeNull();
    http.expectNone(submit);
  });
  it('discards the pending target and cost when switching from healing to a weapon', () => {
    show();
    const heal = click('.ability:nth-child(2)');
    click('.valid');
    expect(heal.getAttribute('aria-pressed')).toBe('true');
    expect(find('#decision').textContent).toContain('Curación sobre Dario');
    expect(document.activeElement).toBe(find('.confirm'));
    click('.ability');
    expect(labels('.ability[aria-pressed=true]')).toEqual(['Espadazo']);
    expect(heal.getAttribute('aria-pressed')).toBe('false');
    expect(page.querySelector('.selected,.confirm')).toBeNull();
    expect(find('#description').textContent).not.toContain('espacio');
    expect(labels('.valid strong')).toEqual(['Goblin 1', 'Goblin 2']);
    http.expectNone(submit);
  });
  it('shows the scope, cost and description for a group without enabling individual targets', () => {
    show(wizardFixture());
    click('.ability:nth-child(2)');
    expect(labels('.selected strong')).toEqual(['Goblin 1', 'Goblin 2']);
    expect(page.querySelector('.valid')).toBeNull();
    expect(find('#decision').textContent).toContain('todos los enemigos');
    expect(find('#description').textContent).toContain('2d6');
    http.expectNone(submit);
    click('.confirm');
    expect(http.expectOne(submit).request.body.action).toEqual({
      type: 'USE_ABILITY',
      abilityId: 'arcane-blast',
      targetIds: [],
    });
  });
  it('requires explicit consent before giving up other choices and offers a visible cancel button', () => {
    show();
    expect(find('.end-turn').hasAttribute('aria-pressed')).toBe(false);
    click('.end-turn');
    expect(
      page.querySelector('app-combat-action-panel button:not(.ability)[aria-pressed]'),
    ).toBeNull();
    expect(find('#decision').textContent).toContain('sin usar');
    click('.confirmations .secondary');
    expect(page.querySelector('.confirm')).toBeNull();
    http.expectNone(submit);
    click('.end-turn');
    click('.confirm');
    expect(http.expectOne(submit).request.body.action).toEqual({ type: 'END_TURN' });
  });
  it('exposes health, spell slots and effects at the current playback step', () => {
    const initial = combatFixture();
    const lyra = initial.state.combatants['p2'];
    lyra.currentHp = 3;
    lyra.effectiveArmorClass = 17;
    lyra.effects = [
      {
        id: 'ward',
        abilityId: 'protect',
        sourceId: 'p2',
        stat: 'ARMOR_CLASS',
        value: 2,
        remainingTurns: 1,
      },
    ];
    initial.state.combatants['p1'].currentHp = 12;
    show(initial);
    click('.ability:nth-child(2)');
    click('.valid.active');
    click('.confirm');

    const hp = () => find('[role=progressbar][aria-label="Vida de Lyra"]');
    const slot = () => find('[data-tone=cleric] app-resource-counter .sr-only');
    expect(hp().getAttribute('aria-valuenow')).toBe('3');
    expect(hp().getAttribute('aria-valuemax')).toBe('10');
    expect(slot().textContent.trim()).toBe('2 espacios de nivel 1 disponibles de 2');

    const heal = { actorId: 'p2', abilityId: 'heal' };
    const bite = { actorId: 'e1', abilityId: 'bite' };
    const result = wizardFixture({
      version: 1,
      events: [
        { type: 'ABILITY_USED', ...heal, targetIds: ['p2'] },
        { type: 'RESOURCE_SPENT', ...heal, resourceId: 'spell_slot_1', amount: 1, remaining: 1 },
        {
          type: 'HEALING_APPLIED',
          ...heal,
          targetId: 'p2',
          rolls: [1],
          modifier: 3,
          amount: 4,
          remainingHp: 7,
        },
        { type: 'EFFECT_EXPIRED', targetId: 'p2', effectId: 'ward' },
        { type: 'TURN_ENDED', actorId: 'p2', round: 1 },
        { type: 'TURN_STARTED', actorId: 'e1', round: 1 },
        { type: 'ABILITY_USED', ...bite, targetIds: ['p2'] },
        {
          type: 'ATTACK_ROLLED',
          ...bite,
          targetId: 'p2',
          roll: 14,
          modifier: 3,
          total: 17,
          armorClass: 15,
          hit: true,
          critical: false,
        },
        {
          type: 'DAMAGE_DEALT',
          ...bite,
          targetId: 'p2',
          rolls: [2],
          modifier: 1,
          damageType: 'PIERCING',
          amount: 3,
          remainingHp: 4,
          halved: false,
        },
        { type: 'TURN_ENDED', actorId: 'e1', round: 1 },
        { type: 'TURN_STARTED', actorId: 'p3', round: 1 },
      ],
    });
    result.state.combatants['p1'].currentHp = 12;
    result.state.combatants['p2'].currentHp = 4;
    result.state.combatants['p2'].resources['spell_slot_1'].current = 1;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      http.expectOne(submit).flush(result);
      harness.detectChanges();
      expect(hp().getAttribute('aria-valuenow')).toBe('3');
      expect(slot().textContent.trim()).toBe('1 espacio de nivel 1 disponible de 2');
      expect(slot().closest('[aria-hidden=true]')).toBeNull();
      expect(find('.field .buff').textContent).toContain('Protección');
      expect(find('.field .buff').closest('[aria-hidden=true]')).toBeNull();
      expect(find('[aria-live=polite]').textContent).toContain('Lyra utiliza Curación');

      vi.advanceTimersByTime(350);
      harness.detectChanges();
      expect(hp().getAttribute('aria-valuenow')).toBe('7');
      expect(find('.field .buff').textContent).toContain('Protección');
      vi.advanceTimersByTime(450);
      harness.detectChanges();
      expect(page.querySelector('.field .buff')).toBeNull();
      expect(hp().getAttribute('aria-valuenow')).toBe('7');
      expect(find('[aria-live=polite]').textContent).not.toContain('Turno de Aldren');
      expect(find('#combat-history').textContent).not.toContain('recibe 3 de daño');

      vi.runAllTimers();
      harness.detectChanges();
      expect(hp().getAttribute('aria-valuenow')).toBe('4');
      expect(slot().textContent.trim()).toBe('1 espacio de nivel 1 disponible de 2');
      expect(find('#combat-history').textContent).toContain('Lyra recibe 3 de daño');
      expect(find('[aria-live=polite]').textContent).toContain('Turno de Aldren');
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
  it.each(['VICTORY', 'DEFEAT'] as const)(
    'defers %s until the log has caught up and keeps the final field accessible',
    (outcome) => {
      show();
      click('.ability');
      click('.valid');
      const result = finishedFixture(outcome);
      result.events = [
        { type: 'ABILITY_USED', actorId: 'p2', targetIds: ['e1'], abilityId: 'sword-strike' },
        {
          type: 'ATTACK_ROLLED',
          actorId: 'p2',
          targetId: 'e1',
          abilityId: 'sword-strike',
          roll: 17,
          modifier: 3,
          total: 20,
          armorClass: 13,
          hit: true,
          critical: false,
        },
        { type: 'COMBAT_ENDED', outcome },
      ];
      http.expectOne(submit).flush(result);
      harness.detectChanges();
      expect(page.textContent).not.toMatch(/Victoria|Derrota/);
      expect(page.querySelector('.ability,.valid,.confirm,.end-turn')).toBeNull();
      expect(find('.context').textContent).toContain('Espadazo');
      click('.skip');
      expect(find('app-combat-result h2').textContent).toBe(
        outcome === 'VICTORY' ? 'Victoria' : 'Derrota',
      );
      expect(page.querySelectorAll('.field .defeated')).toHaveLength(outcome === 'VICTORY' ? 2 : 3);
      expect(document.activeElement).toBe(find('app-combat-result button'));
      expect(find('#combat-history').textContent).toContain('Lyra utiliza Espadazo sobre Goblin 1');
      click('summary');
      expect(find('details[open] p').textContent).toContain('d20 (17) + 3 = 20 contra CA 13');
      expect(page.querySelector('.skip')).toBeNull();
    },
  );
  it('offers only a read after a lost connection and never displays the internal error', () => {
    show();
    click('.ability');
    click('.valid');
    http.expectOne(submit).error(new ProgressEvent('error'));
    harness.detectChanges();
    expect(page.textContent).toContain('Actualizando');
    http.expectOne(url).flush('internal trace', { status: 503, statusText: 'Unavailable' });
    harness.detectChanges();
    expect(page.textContent).not.toContain('internal trace');
    expect(page.querySelector('.ability,.valid,.skip')).toBeNull();
    click('.failure button');
    show(wizardFixture({ version: 1 }));
    expect(find('#turn').textContent).toContain('Aldren');
    expect(find('app-combat-log').textContent).toContain('Pueden faltar');
  });
});
