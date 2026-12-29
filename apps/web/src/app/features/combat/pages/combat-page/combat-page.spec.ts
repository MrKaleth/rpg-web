import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  COMBAT_ID,
  combatFixture,
  finishedFixture,
  wizardFixture,
} from '../../testing/combat.fixture';
import { CombatPage } from './combat-page';

const url = '/api/combats/' + COMBAT_ID;
const submit = url + '/actions';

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
    expect(find('.field .active').textContent).toMatch(/Lyra.*Clérigo.*10 \/ 10 HP.*CA 15.*2\/2/);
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
    click('.valid');
    expect(find('#decision').textContent).toContain('Curación sobre Dario');
    expect(find('#description').textContent).toContain('1 espacio de nivel 1');
    expect(document.activeElement).toBe(find('.confirm'));
    click('.valid.active');
    expect(find('#decision').textContent).toContain('Curación sobre Lyra');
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
    click('.end-turn');
    expect(find('#decision').textContent).toContain('sin usar');
    click('.confirmations .secondary');
    expect(page.querySelector('.confirm')).toBeNull();
    http.expectNone(submit);
    click('.end-turn');
    click('.confirm');
    expect(http.expectOne(submit).request.body.action).toEqual({ type: 'END_TURN' });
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
