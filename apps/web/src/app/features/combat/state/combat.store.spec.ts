import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { createEnvironmentInjector, EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { encounterFixture, RUN_ID, runFixture } from '../../adventures/testing/adventure.fixture';
import type { AbilityPresentation, UseAbility } from '../models/combat.model';
import { CombatPlaybackService } from '../playback/combat-playback.service';
import {
  COMBAT_ID,
  combatFixture,
  finishedFixture,
  wizardFixture,
} from '../testing/combat.fixture';
import { CombatStore } from './combat.store';

const otherId = 'c75806b4-d79d-4891-83f1-e3cc9d38765a';
const endpoint = '/api/combats';
const activeUrl = endpoint + '/active';
const activeRun = '/api/adventure-runs/active';
const runUrl = '/api/adventure-runs/' + RUN_ID;
const abandonUrl = runUrl + '/abandon';
const byId = endpoint + '/' + COMBAT_ID;
const actions = byId + '/actions';

function ability(
  targeting: AbilityPresentation['targeting'],
  targetIds: string[],
  paid = false,
): UseAbility {
  return {
    type: 'USE_ABILITY',
    abilityId: 'starlight',
    targetIds,
    ability: {
      name: 'Luz estelar',
      description: 'Una estela de luz.',
      category: 'CLASS_FEATURE',
      actionCost: 'ACTION',
      targeting,
      resourceCost: paid ? { resourceId: 'spark', amount: 2 } : null,
    },
  };
}

function reject(request: TestRequest, status: number, code: string): void {
  request.flush({ code, message: 'Internal details' }, { status, statusText: 'Failure' });
}

function noActive(request: TestRequest): void {
  request.flush(null, { status: 204, statusText: 'No Content' });
}

describe('CombatStore', () => {
  let store: CombatStore;
  let playback: CombatPlaybackService;
  let http: HttpTestingController;
  let router: Router;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        CombatStore,
        CombatPlaybackService,
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });
    store = TestBed.inject(CombatStore);
    playback = TestBed.inject(CombatPlaybackService);
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    vi.spyOn(router, 'navigate').mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    http.verify();
  });

  function open(combat = combatFixture()): void {
    store.enter(combat.combatId);
    http.expectOne({ method: 'GET', url: endpoint + '/' + combat.combatId }).flush(combat);
  }

  function start(): TestRequest {
    store.enter(null);
    noActive(http.expectOne(activeUrl));
    noActive(http.expectOne(activeRun));
    store.createCombat();
    return http.expectOne({ method: 'POST', url: endpoint });
  }

  function heal(url = actions): TestRequest {
    store.selectAbility('heal');
    store.selectTarget('p1');
    store.confirm();
    return http.expectOne({ method: 'POST', url });
  }

  function expectBlocked(): void {
    expect(store.canAct()).toBe(false);
    expect(store.canAbandon()).toBe(false);
    store.requestAbandon();
    expect(store.confirmingAbandon()).toBe(false);
    store.abandon();
    expect(store.canConfirm()).toBe(false);
    expect(store.canEndTurn()).toBe(false);
    expect(store.abilities()).toEqual([]);
    store.selectAbility('heal');
    store.selectTarget('p1');
    store.endTurn();
    store.confirm();
    store.cancel();
    store.sync();
    store.retry();
    store.createCombat();
    http.expectNone((request) => request.method === 'POST');
  }

  it('waits for both active reads, offers creation only after two 204s and accepts one click', () => {
    expect(store.phase()).toBe('loading');
    expect(store.confirmedCombat()).toBeNull();
    expect(playback.displayState()).toBeNull();
    store.enter(null);
    store.enter(null);
    expectBlocked();
    noActive(http.expectOne({ method: 'GET', url: activeUrl }));
    expect(store.phase()).toBe('loading');
    expectBlocked();
    noActive(http.expectOne({ method: 'GET', url: activeRun }));
    expect(store.phase()).toBe('idle');
    store.createCombat();
    store.createCombat();
    expect(store.isStarting()).toBe(true);
    const create = http.expectOne({ method: 'POST', url: endpoint });
    expectBlocked();
    create.flush(combatFixture({ events: [{ type: 'ROUND_STARTED', round: 1 }] }));
    expect(store.phase()).toBe('replaying');
    expect(router.navigate).toHaveBeenCalledWith(['/combat'], {
      queryParams: { id: COMBAT_ID },
      replaceUrl: true,
    });
    store.enter(COMBAT_ID);
    expect(store.phase()).toBe('replaying');
    playback.skip();
    expect(store.phase()).toBe('ready');
    expect(playback.displayState()?.activeCombatantId).toBe('p2');
  });

  it('recovers the active combat without playing old events or re-reading the replacement URL', () => {
    store.enter(null);
    http.expectOne(activeUrl).flush(combatFixture());
    expect(store.phase()).toBe('ready');
    expect(store.confirmedCombat()).toEqual(combatFixture());
    expect(router.navigate).toHaveBeenCalledWith(['/combat'], {
      queryParams: { id: COMBAT_ID },
      replaceUrl: true,
    });
    store.enter(COMBAT_ID);
    expect(playback.log()).toEqual([]);
  });

  it('recovers an encounter started between active reads and retries only the failed read', () => {
    store.enter(null);
    noActive(http.expectOne(activeUrl));
    reject(http.expectOne(activeRun), 503, 'DATABASE_UNAVAILABLE');
    expect(store.phase()).toBe('error');
    expect(store.canRetry()).toBe(true);
    store.createCombat();
    store.retry();
    store.retry();
    const { run, combat } = encounterFixture(1);
    http.expectOne(activeRun).flush(run);
    expectBlocked();
    http.expectOne(endpoint + '/' + combat.combatId).flush({ ...combat, events: [] });
    expect(store.phase()).toBe('ready');
    expect(store.confirmedCombat()?.combatId).toBe(combat.combatId);
    expect(playback.log()).toEqual([]);
    expect(router.navigate).toHaveBeenCalledWith(['/combat'], {
      queryParams: { id: combat.combatId },
      replaceUrl: true,
    });
  });

  it('uses the immutable transferred encounter only on entry and cancels its playback on route changes', () => {
    vi.useFakeTimers();
    const { combat } = encounterFixture(1);
    store.enter(combat.combatId, combat);
    expect(store.phase()).toBe('replaying');
    expect(store.confirmedCombat()).toBe(combat);
    expect(playback.log().length).toBeGreaterThan(0);
    expectBlocked();
    store.enter(COMBAT_ID, combat);
    expect(store.phase()).toBe('loading');
    http.expectOne(byId).flush(finishedFixture('VICTORY'));
    vi.runAllTimers();
    expect(store.phase()).toBe('finished');
    expect(store.confirmedCombat()?.combatId).toBe(COMBAT_ID);
    store.enter(combat.combatId);
    http.expectOne(endpoint + '/' + combat.combatId).flush({ ...combat, events: [] });
    expect(store.phase()).toBe('ready');
    expect(playback.log()).toEqual([]);
    expect(router.navigate).not.toHaveBeenCalled();
    expect(combat).toEqual(encounterFixture(1).combat);
  });

  it('recovers the final result by id and keeps it until the replacement arrives', () => {
    open(finishedFixture('DEFEAT'));
    expect(store.phase()).toBe('finished');
    expect(store.isFinished()).toBe(true);
    expect(router.navigate).not.toHaveBeenCalled();
    playback.addNotice('Partida anterior');
    store.createCombat();
    expect(store.isStarting()).toBe(true);
    expect(store.isFinished()).toBe(true);
    expect(store.confirmedCombat()?.status).toBe('DEFEAT');
    http.expectOne(endpoint).flush(combatFixture({ combatId: otherId }));
    expect(store.isFinished()).toBe(false);
    expect(store.phase()).toBe('ready');
    expect(playback.log()).toEqual([]);
    expect(router.navigate).toHaveBeenCalledWith(['/combat'], {
      queryParams: { id: otherId },
      replaceUrl: true,
    });
  });

  it('submits only an explicitly chosen legal single target for a free action, even with one option', () => {
    open(combatFixture({ version: 9, availableActions: [ability('SINGLE_ALLY', ['p3'])] }));
    expect(store.canEndTurn()).toBe(false);
    store.endTurn();
    store.selectAbility('unavailable');
    expect(store.selectedAbility()).toBeNull();
    store.selectAbility('starlight');
    expect(store.selectableTargets()).toEqual(['p3']);
    store.selectTarget('p2');
    store.confirm();
    http.expectNone(actions);
    store.selectTarget('p3');
    store.selectTarget('p3');
    const request = http.expectOne(actions);
    expect(request.request.body).toEqual({
      expectedVersion: 9,
      action: { type: 'USE_ABILITY', abilityId: 'starlight', targetIds: ['p3'] },
    });
    request.flush(wizardFixture({ version: 10 }));
    expect(store.selectedAbility()).toBeNull();
    expect(store.selectedTargetId()).toBeNull();
    expect(store.phase()).toBe('ready');
    expect(store.confirmedCombat()?.version).toBe(10);
  });

  it('groups options by ability, allows changing paid targets and clears a pending choice on cancellation or switching', () => {
    open(
      combatFixture({
        availableActions: [
          ability('SINGLE_ENEMY', ['e1'], true),
          ability('SINGLE_ENEMY', ['e2'], true),
          { type: 'END_TURN' },
        ],
      }),
    );
    expect(store.abilities()).toHaveLength(1);
    store.selectAbility('starlight');
    expect(store.selectableTargets()).toEqual(['e1', 'e2']);
    expect(store.canConfirm()).toBe(false);
    store.selectTarget('e2');
    expect(store.canConfirm()).toBe(true);
    store.endTurn();
    expect(store.selectedTargetId()).toBeNull();
    expect(store.endTurnPending()).toBe(true);
    store.cancel();
    expect(store.canConfirm()).toBe(false);
    store.selectAbility('starlight');
    store.selectTarget('e2');
    store.selectTarget('e1');
    expect(store.selectedTargetId()).toBe('e1');
    http.expectNone(actions);
    store.confirm();
    store.confirm();
    const request = http.expectOne(actions);
    expect(request.request.body).toEqual({
      expectedVersion: 0,
      action: { type: 'USE_ABILITY', abilityId: 'starlight', targetIds: ['e1'] },
    });
    request.flush(wizardFixture({ version: 1 }));
  });

  it.each([
    ['SELF', ['p2']],
    ['ALL_ALLIES', ['p2', 'p3', 'p1']],
    ['ALL_ENEMIES', ['e1', 'e2']],
  ] as const)(
    'highlights %s but sends no arbitrary ids, only after confirmation',
    (targeting, scope) => {
      open(combatFixture({ availableActions: [ability(targeting, [])] }));
      store.selectAbility('starlight');
      expect(store.highlightedTargets()).toEqual(scope);
      expect(store.selectableTargets()).toEqual([]);
      expect(store.canConfirm()).toBe(true);
      store.selectTarget('p1');
      http.expectNone(actions);
      store.confirm();
      const request = http.expectOne(actions);
      expect(request.request.body).toEqual({
        expectedVersion: 0,
        action: { type: 'USE_ABILITY', abilityId: 'starlight', targetIds: [] },
      });
      request.flush(wizardFixture({ version: 1 }));
    },
  );

  it('requires confirmation to give up other options but directly submits the only legal END_TURN', () => {
    open();
    store.endTurn();
    expect(store.endTurnPending()).toBe(true);
    http.expectNone(actions);
    store.confirm();
    const first = http.expectOne(actions);
    expect(first.request.body).toEqual({ expectedVersion: 0, action: { type: 'END_TURN' } });
    first.flush(wizardFixture({ version: 1, availableActions: [{ type: 'END_TURN' }] }));
    store.endTurn();
    const second = http.expectOne(actions);
    expect(second.request.body).toEqual({ expectedVersion: 1, action: { type: 'END_TURN' } });
    second.flush(combatFixture({ version: 2 }));
  });

  it('keeps the previous display during submission and the latest immutable DTO throughout playback', () => {
    vi.useFakeTimers();
    const initial = combatFixture();
    open(initial);
    const request = heal();
    expect(store.phase()).toBe('submitting');
    expect(store.canSkipPlayback()).toBe(false);
    expect(store.selectedAbility()).toBeNull();
    expectBlocked();
    const next = wizardFixture({
      version: 1,
      events: [
        { type: 'ABILITY_USED', actorId: 'p2', abilityId: 'heal', targetIds: ['p1'] },
        {
          type: 'HEALING_APPLIED',
          actorId: 'p2',
          abilityId: 'heal',
          targetId: 'p1',
          amount: 5,
          remainingHp: 10,
          rolls: [2],
          modifier: 3,
        },
        {
          type: 'DAMAGE_DEALT',
          actorId: 'e1',
          abilityId: 'bite',
          targetId: 'p1',
          amount: 3,
          remainingHp: 7,
          rolls: [1],
          modifier: 2,
          damageType: 'PIERCING',
          halved: false,
        },
      ],
    });
    next.state.combatants['p1'].currentHp = 7;
    const original = structuredClone(next);
    request.flush(next);
    expect(store.phase()).toBe('replaying');
    expect(store.canSkipPlayback()).toBe(true);
    expect(store.confirmedCombat()).toEqual(original);
    const visibleHp = () => playback.displayState()?.combatants['p1'].currentHp;
    expect(visibleHp()).toBe(5);
    expectBlocked();
    vi.advanceTimersToNextTimer();
    expect(visibleHp()).toBe(10);
    expect(store.confirmedCombat()).toEqual(original);
    vi.runAllTimers();
    expect(visibleHp()).toBe(7);
    expect(store.phase()).toBe('ready');
    expect(store.abilities().map((use) => use.abilityId)).toEqual(['fire-bolt', 'arcane-blast']);
    expect(initial).toEqual(combatFixture());
    expect(next).toEqual(original);
  });

  it('withholds the result while the final events are playing', () => {
    open();
    const result = finishedFixture('VICTORY');
    result.events = [
      { type: 'COMBATANT_DEFEATED', targetId: 'e2' },
      { type: 'COMBAT_ENDED', outcome: 'VICTORY' },
    ];
    store.endTurn();
    store.confirm();
    http.expectOne(actions).flush(result);
    expect(store.confirmedCombat()?.status).toBe('VICTORY');
    expect(store.isFinished()).toBe(false);
    expectBlocked();
    playback.skip();
    expect(store.isFinished()).toBe(true);
    expect(store.phase()).toBe('finished');
    expect(store.canSkipPlayback()).toBe(false);
  });

  it('cancels the obsolete request, selection, log and playback on route reuse', () => {
    vi.useFakeTimers();
    open();
    heal().flush(wizardFixture({ version: 1, events: [{ type: 'ROUND_STARTED', round: 2 }] }));
    store.enter(otherId);
    expect(store.phase()).toBe('loading');
    expect(playback.log()).toEqual([]);
    expect(playback.displayState()).toBeNull();
    http.expectOne(endpoint + '/' + otherId).flush(combatFixture({ combatId: otherId }));
    const obsolete = heal(endpoint + '/' + otherId + '/actions');
    store.enter(COMBAT_ID);
    expect(obsolete.cancelled).toBe(true);
    http.expectOne(byId).flush(finishedFixture('VICTORY'));
    expect(() => obsolete.flush(wizardFixture({ combatId: otherId, version: 1 }))).toThrow(
      /cancel/,
    );
    vi.runAllTimers();
    expect(store.phase()).toBe('finished');
    expect(store.confirmedCombat()?.combatId).toBe(COMBAT_ID);
    expect(playback.log()).toEqual([]);
    expect(store.selectedAbility()).toBeNull();
  });

  it('cancels pending reads when destroying the page injector', () => {
    const injector = createEnvironmentInjector(
      [CombatStore, CombatPlaybackService],
      TestBed.inject(EnvironmentInjector),
    );
    injector.get(CombatStore).enter(COMBAT_ID);
    const request = http.expectOne(byId);
    injector.destroy();
    expect(request.cancelled).toBe(true);
  });

  describe('abandonment', () => {
    function submitAbandon() {
      store.requestAbandon();
      expect(store.confirmingAbandon()).toBe(true);
      store.abandon();
      expect(store.phase()).toBe('abandoning');
      expect(store.confirmingAbandon()).toBe(false);
      store.abandon();
      return http.expectOne({ method: 'POST', url: abandonUrl });
    }

    it.each(['TRAINING', 'ADVENTURE'] as const)(
      'requires confirmation and closes %s once, preserving HP, resources and the prior snapshot',
      (type) => {
        vi.useFakeTimers();
        const source = type === 'TRAINING' ? combatFixture() : encounterFixture().combat;
        const combat = { ...source, version: 7, events: [] };
        const original = structuredClone(combat);
        open(combat);
        store.abandon();
        http.expectNone(abandonUrl);
        store.selectAbility('heal');
        store.selectTarget('p1');
        store.requestAbandon();
        expect(store.confirmingAbandon()).toBe(true);
        expect(store.canAct()).toBe(false);
        expect(store.canConfirm()).toBe(false);
        store.confirm();
        store.cancel();
        expect(store.canAct()).toBe(true);
        expect(store.selectedAbility()).toBeNull();
        http.expectNone((req) => req.method === 'POST');
        const request = submitAbandon();
        expect(request.request.body).toEqual({
          expectedLastCombatId: COMBAT_ID,
          expectedCombatVersion: 7,
        });
        expectBlocked();
        const closed = runFixture('ABANDONED');
        request.flush({
          ...closed,
          type,
          adventureId: combat.adventureId,
          name: combat.adventureName,
          totalEncounters: combat.totalEncounters,
          lastCombat: { ...closed.lastCombat, version: 8 },
        });
        playback.skip();
        vi.runAllTimers();
        expect(store.phase()).toBe('finished');
        expect(store.confirmedCombat()).toEqual({
          ...original,
          version: 8,
          status: 'ABANDONED',
          runPhase: 'ABANDONED',
          availableActions: [],
          state: { ...original.state, activeCombatantId: null },
        });
        expect(playback.displayState()?.combatants).toEqual(original.state.combatants);
        expect(playback.displayState()?.activeCombatantId).toBeNull();
        expect(playback.log()).toEqual([]);
        expect(combat).toEqual(original);
        expectBlocked();
      },
    );

    it('recovers the specific run and its new combat version after a competing action', () => {
      open();
      reject(submitAbandon(), 409, 'ADVENTURE_STATE_CONFLICT');
      expect(store.phase()).toBe('syncing');
      expectBlocked();
      const current = runFixture();
      http.expectOne({ method: 'GET', url: runUrl }).flush({
        ...current,
        lastCombat: { ...current.lastCombat, version: 1 },
      });
      expectBlocked();
      http.expectOne(byId).flush(wizardFixture({ version: 1 }));
      expect(store.phase()).toBe('ready');
      expect(store.confirmedCombat()?.version).toBe(1);
      expect(store.notice()).toContain('actualizado');
      expect(store.confirmingAbandon()).toBe(false);
    });

    it('retries only GET for the known run after losing the abandonment response', () => {
      open();
      submitAbandon().error(new ProgressEvent('timeout'));
      expect(store.notice()).toContain('pudo haber guardado');
      reject(http.expectOne(runUrl), 503, 'DATABASE_UNAVAILABLE');
      expect(store.phase()).toBe('error');
      expect(store.error()).toContain('pudo haber guardado');
      store.retry();
      expectBlocked();
      http.expectOne({ method: 'GET', url: runUrl }).flush(runFixture('ABANDONED'));
      const abandoned = combatFixture({
        status: 'ABANDONED',
        runPhase: 'ABANDONED',
        version: 1,
        availableActions: [],
      });
      abandoned.state.activeCombatantId = null;
      http.expectOne(byId).flush(abandoned);
      expect(store.phase()).toBe('finished');
      expect(store.confirmedCombat()).toEqual(abandoned);
      expect(playback.log().every((line) => line.kind === 'info')).toBe(true);
      expectBlocked();
    });

    it('cancels the dialog or outstanding POST on navigation to a different encounter', () => {
      open();
      store.requestAbandon();
      store.enter(otherId);
      expect(store.confirmingAbandon()).toBe(false);
      http.expectOne(endpoint + '/' + otherId).flush(combatFixture({ combatId: otherId }));
      const stale = submitAbandon();
      store.enter(COMBAT_ID);
      expect(stale.cancelled).toBe(true);
      http.expectOne(byId).flush(combatFixture({ version: 1 }));
      expect(() => stale.flush(runFixture('ABANDONED'))).toThrow(/cancel/);
      expect(store.phase()).toBe('ready');
      expect(store.confirmedCombat()?.combatId).toBe(COMBAT_ID);
    });
  });

  describe('recovery', () => {
    it.each([
      ['COMBAT_VERSION_CONFLICT', 'ACTIVE'],
      ['COMBAT_VERSION_CONFLICT', 'VICTORY'],
      ['COMBAT_VERSION_CONFLICT', 'DEFEAT'],
      ['COMBAT_ALREADY_FINISHED', 'DEFEAT'],
    ] as const)(
      'reads the original id after %s and accepts the current %s state',
      (code, status) => {
        open();
        reject(heal(), 409, code);
        expect(store.phase()).toBe('syncing');
        expect(store.confirmedCombat()?.version).toBe(0);
        expect(store.selectedTargetId()).toBeNull();
        expectBlocked();
        http.expectNone(activeUrl);
        const current =
          status === 'ACTIVE' ? wizardFixture({ version: 1 }) : finishedFixture(status);
        http.expectOne({ method: 'GET', url: byId }).flush(current);
        expect(store.confirmedCombat()).toEqual(current);
        expect(store.phase()).toBe(status === 'ACTIVE' ? 'ready' : 'finished');
        expect(store.notice()).toContain('actualizado');
        expect(playback.log()).toEqual([
          expect.objectContaining({ kind: 'info', message: expect.stringContaining('faltar') }),
        ]);
        expect(playback.displayState()?.combatants).toEqual(current.state.combatants);
      },
    );

    it.each(['ACTIVE_COMBAT_EXISTS', 'ACTIVE_ADVENTURE_EXISTS'])(
      'reads the active combat after %s',
      (code) => {
        reject(start(), 409, code);
        expect(store.phase()).toBe('syncing');
        expectBlocked();
        if (code === 'ACTIVE_ADVENTURE_EXISTS') http.expectOne(activeRun).flush(runFixture());
        const url = code === 'ACTIVE_ADVENTURE_EXISTS' ? byId : activeUrl;
        http.expectOne(url).flush(combatFixture({ version: 4 }));
        expect(store.notice()).toContain('recuperado');
        expect(store.phase()).toBe('ready');
        expect(store.confirmedCombat()?.version).toBe(4);
        expect(router.navigate).toHaveBeenCalledWith(['/combat'], {
          queryParams: { id: COMBAT_ID },
          replaceUrl: true,
        });
      },
    );

    it('requires an explicit new decision after an active combat has disappeared', () => {
      open(finishedFixture('VICTORY'));
      store.createCombat();
      reject(http.expectOne(endpoint), 409, 'ACTIVE_COMBAT_EXISTS');
      noActive(http.expectOne(activeUrl));
      noActive(http.expectOne(activeRun));
      expect(store.phase()).toBe('idle');
      expect(store.confirmedCombat()).toBeNull();
      expect(router.navigate).toHaveBeenCalledWith(['/combat'], {
        queryParams: {},
        replaceUrl: true,
      });
      store.enter(null);
      http.expectNone(endpoint);
    });

    it('rechecks the active run when the party changed and retries only a read after an outage', () => {
      reject(start(), 409, 'ADVENTURE_STATE_CONFLICT');
      expect(store.phase()).toBe('syncing');
      expectBlocked();
      http.expectOne({ method: 'GET', url: activeRun }).error(new ProgressEvent('error'));
      expect(store.canRetry()).toBe(true);
      store.retry();
      noActive(http.expectOne({ method: 'GET', url: activeRun }));
      expect(store.phase()).toBe('idle');
      expect(store.notice()).toContain('grupo ha cambiado');
      expect(store.confirmedCombat()).toBeNull();
      expect(playback.displayState()).toBeNull();
      http.expectNone((request) => request.method === 'POST');
      store.createCombat();
      store.createCombat();
      http.expectOne({ method: 'POST', url: endpoint }).flush(combatFixture());
      expect(store.phase()).toBe('ready');
    });

    it('recovers an existing combat by id after a stale candidate without starting another', () => {
      reject(start(), 409, 'ADVENTURE_STATE_CONFLICT');
      http.expectOne(activeRun).flush(runFixture());
      expectBlocked();
      const current = combatFixture({ version: 2 });
      http.expectOne({ method: 'GET', url: byId }).flush(current);
      expect(store.confirmedCombat()).toEqual(current);
      expect(store.phase()).toBe('ready');
      expect(router.navigate).toHaveBeenCalledExactlyOnceWith(['/combat'], {
        queryParams: { id: COMBAT_ID },
        replaceUrl: true,
      });
    });

    it('offers the existing transition instead of another battle when the run has no active combat', () => {
      reject(start(), 409, 'ACTIVE_ADVENTURE_EXISTS');
      const run = runFixture('BETWEEN_ENCOUNTERS');
      http.expectOne(activeRun).flush(run);
      expect(store.phase()).toBe('between');
      expect(store.pendingRun()).toEqual(run);
      expect(store.confirmedCombat()).toBeNull();
      expectBlocked();
    });

    it.each([409, 422])('provides guidance for an unprepared party (HTTP %i)', (status) => {
      reject(start(), status, 'PARTY_NOT_READY');
      expect(store.phase()).toBe('error');
      expect(store.error()).toContain('grupo');
      expectBlocked();
    });

    it('locks the historical turn after another tab abandons the combat during a submission', () => {
      open();
      reject(heal(), 409, 'COMBAT_VERSION_CONFLICT');
      const current = combatFixture({
        status: 'ABANDONED',
        runPhase: 'ABANDONED',
        version: 1,
        availableActions: [],
      });
      current.state.activeCombatantId = null;
      http.expectOne(byId).flush(current);
      expect(store.phase()).toBe('finished');
      expect(store.confirmedCombat()).toEqual(current);
      expectBlocked();
    });

    it.each([
      ['INSUFFICIENT_RESOURCES', 'Lyra no dispone de recursos'],
      ['INVALID_TARGET', 'objetivo'],
      ['ABILITY_NOT_KNOWN', 'habilidad'],
    ])('allows another decision or an explicit read on a recoverable %s', (code, message) => {
      open();
      const before = playback.displayState();
      reject(heal(), 422, code);
      expect(store.phase()).toBe('ready');
      expect(store.canAct()).toBe(true);
      expect(store.selectedAbility()).toBeNull();
      expect(store.error()).toContain(message);
      expect(store.canSync()).toBe(true);
      expect(store.confirmedCombat()).toEqual(combatFixture());
      expect(playback.displayState()).toBe(before);
      expect(playback.log()).toEqual([]);
      store.sync();
      store.sync();
      expect(store.phase()).toBe('syncing');
      http.expectOne(byId).flush(combatFixture());
      expect(store.phase()).toBe('ready');
      expect(store.error()).toBeNull();
      expect(playback.log()).toEqual([]);
    });

    it('lets the player make a different legal decision after a rejection', () => {
      open();
      reject(heal(), 422, 'INSUFFICIENT_RESOURCES');
      store.selectAbility('sword-strike');
      store.selectTarget('e2');
      const retry = http.expectOne(actions);
      expect(retry.request.body).toEqual({
        expectedVersion: 0,
        action: { type: 'USE_ABILITY', abilityId: 'sword-strike', targetIds: ['e2'] },
      });
      retry.flush(wizardFixture({ version: 1 }));
      expect(store.error()).toBeNull();
    });

    it('offers only a read after an invalid request body', () => {
      open();
      reject(heal(), 400, 'INVALID_REQUEST');
      expect(store.phase()).toBe('error');
      expect(store.selectedTargetId()).toBeNull();
      expect(store.canRetry()).toBe(true);
      expect(store.error()).toContain('petición');
      store.retry();
      http.expectOne({ method: 'GET', url: byId }).flush(combatFixture());
      expect(store.phase()).toBe('ready');
    });

    it.each(['', 'bad-id', '/active', '11111111-2222-4333-0444-555555555555'])(
      'rejects invalid id "%s" before sending a request',
      (id) => {
        store.enter(id);
        expect(store.phase()).toBe('error');
        expect(store.error()).toContain('enlace');
        expect(store.canRetry()).toBe(false);
        expect(router.navigate).not.toHaveBeenCalled();
      },
    );

    it.each([
      [400, 'INVALID_COMBAT_ID', 'enlace', false],
      [403, 'DEV_ACCESS_DISABLED', 'desarrollo', false],
      [404, 'DEV_USER_NOT_FOUND', 'usuario', false],
      [404, 'PARTY_NOT_FOUND', 'grupo', false],
      [404, 'COMBAT_NOT_FOUND', 'encontrado el combate', false],
      [500, 'INVALID_COMBAT_SNAPSHOT', 'estado guardado', true],
      [500, 'UNSUPPORTED_SNAPSHOT_VERSION', 'compatible', true],
      [500, 'CONTENT_VERSION_NOT_FOUND', 'contenido', true],
      [500, 'COMBAT_ENGINE_ERROR', 'resolver el combate', true],
      [500, 'INVALID_REWARD_RECEIPT', 'recompensas', true],
      [500, 'REWARD_STATE_INCONSISTENT', 'recompensas', true],
      [500, 'INTERNAL_SERVER_ERROR', 'servidor', true],
      [503, 'DATABASE_UNAVAILABLE', 'temporalmente', true],
    ] as const)(
      'handles HTTP %i with %s on a direct read without a fallback combat',
      (status, code, message, retry) => {
        store.enter(COMBAT_ID);
        reject(http.expectOne(byId), status, code);
        expect(store.phase()).toBe('error');
        expect(store.confirmedCombat()).toBeNull();
        expect(store.error()).toContain(message);
        expect(store.error()).not.toContain('Internal details');
        expect(store.canRetry()).toBe(retry);
        expect(router.navigate).not.toHaveBeenCalled();
        expect(playback.log()).toEqual([]);
      },
    );

    it('recovers a committed action whose response was lost without fabricating events', () => {
      open();
      heal().error(new ProgressEvent('error'));
      expect(store.phase()).toBe('syncing');
      expectBlocked();
      expect(store.confirmedCombat()?.version).toBe(0);
      const current = wizardFixture({ version: 1 });
      http.expectOne(byId).flush(current);
      expect(store.confirmedCombat()).toEqual(current);
      expect(store.phase()).toBe('ready');
      expect(store.notice()).toContain('sincronizado');
      expect(playback.log().map((entry) => entry.kind)).toEqual(['info']);
    });

    it.each([500, 502, 503, 408])(
      'keeps decisions locked through HTTP %i and failed recovery, only retrying the read',
      (status) => {
        open();
        reject(heal(), status, 'INTERNAL_SERVER_ERROR');
        http.expectOne(byId).error(new ProgressEvent('error'));
        expect(store.phase()).toBe('error');
        expect(store.canAct()).toBe(false);
        expect(store.canRetry()).toBe(true);
        expect(store.confirmedCombat()?.version).toBe(0);
        expect(playback.log()).toEqual([]);
        store.retry();
        store.retry();
        expect(store.phase()).toBe('syncing');
        http.expectOne({ method: 'GET', url: byId }).flush(combatFixture());
        expect(store.error()).toBeNull();
        expect(store.phase()).toBe('ready');
        expect(store.confirmedCombat()?.version).toBe(0);
        expect(playback.log()).toEqual([]);
      },
    );

    it.each([true, false])(
      'checks the active run after an interrupted creation (committed %s)',
      (committed) => {
        start().error(new ProgressEvent('timeout'));
        const read = http.expectOne({ method: 'GET', url: activeRun });
        expectBlocked();
        if (committed) {
          read.flush(runFixture());
          http.expectOne(byId).flush(combatFixture());
        } else noActive(read);
        expect(store.phase()).toBe(committed ? 'ready' : 'idle');
        expect(playback.log()).toEqual([]);
      },
    );
  });
});
