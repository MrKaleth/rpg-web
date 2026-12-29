import { createEnvironmentInjector, EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { ActiveEffect, CombatEvent } from '../models/combat.model';
import { combatFixture, wizardFixture } from '../testing/combat.fixture';
import { CombatPlaybackService } from './combat-playback.service';

const bite = { actorId: 'e1', abilityId: 'bite' };
const damage: CombatEvent = {
  type: 'DAMAGE_DEALT',
  ...bite,
  targetId: 'p1',
  amount: 3,
  remainingHp: 7,
  rolls: [2],
  modifier: 1,
  damageType: 'PIERCING',
  halved: false,
};
const protect: ActiveEffect = {
  id: 'shield',
  sourceId: 'p2',
  abilityId: 'protect',
  stat: 'ARMOR_CLASS',
  value: 2,
  remainingTurns: 2,
};
const applied: CombatEvent = {
  type: 'EFFECT_APPLIED',
  actorId: 'p2',
  abilityId: 'protect',
  targetId: 'p1',
  effect: protect,
};

function healAndBite() {
  const heal = { actorId: 'p2', abilityId: 'heal' };
  const confirmed = wizardFixture({
    version: 1,
    events: [
      { type: 'ABILITY_USED', ...heal, targetIds: ['p1'] },
      { type: 'RESOURCE_SPENT', ...heal, resourceId: 'spell_slot_1', amount: 1, remaining: 1 },
      {
        type: 'HEALING_APPLIED',
        ...heal,
        targetId: 'p1',
        rolls: [2],
        modifier: 3,
        amount: 5,
        remainingHp: 10,
      },
      { type: 'TURN_ENDED', actorId: 'p2', round: 1 },
      { type: 'TURN_STARTED', actorId: 'e1', round: 1 },
      { type: 'ABILITY_USED', ...bite, targetIds: ['p1'] },
      {
        type: 'ATTACK_ROLLED',
        ...bite,
        targetId: 'p1',
        roll: 17,
        modifier: 3,
        total: 20,
        hit: true,
        critical: false,
        armorClass: 16,
      },
      damage,
      { type: 'TURN_ENDED', actorId: 'e1', round: 1 },
      { type: 'TURN_STARTED', actorId: 'p3', round: 1 },
    ],
  });
  confirmed.state.combatants['p1'].currentHp = 7;
  confirmed.state.combatants['p2'].resources['spell_slot_1'].current = 1;
  Object.freeze(confirmed.state.combatants['p1']);
  Object.freeze(confirmed.state.combatants['p2'].resources['spell_slot_1']);
  Object.freeze(confirmed.events);
  return Object.freeze(confirmed);
}

describe('CombatPlaybackService', () => {
  let playback: CombatPlaybackService;
  let injector: EnvironmentInjector;
  const hp = () => playback.displayState()?.combatants['p1'].currentHp;
  const messages = () => playback.log().map((entry) => entry.message);

  beforeEach(() => {
    vi.useFakeTimers();
    injector = createEnvironmentInjector(
      [CombatPlaybackService],
      TestBed.inject(EnvironmentInjector),
    );
    playback = injector.get(CombatPlaybackService);
  });

  afterEach(() => {
    if (!injector.destroyed) injector.destroy();
    vi.restoreAllMocks();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('projects 5 → 10 → 7 HP in order without ever changing the confirmed 7 HP', () => {
    const initial = combatFixture();
    const confirmed = healAndBite();
    const done = vi.fn();
    playback.sync(initial);
    playback.play(confirmed, done);
    expect(playback.speed()).toBe(1);
    expect(playback.message()).toBe('Lyra utiliza Curación sobre Dario');
    expect(playback.displayState()?.combatants['p2'].resources['spell_slot_1'].current).toBe(1);
    expect(initial.state.combatants['p2'].resources['spell_slot_1'].current).toBe(2);
    expect(hp()).toBe(5);
    expect(confirmed.state.combatants['p1'].currentHp).toBe(7);
    vi.advanceTimersByTime(350);
    expect(hp()).toBe(10);
    expect(playback.cue()).toEqual({ kind: 'heal', targetIds: ['p1'], label: '+5' });
    expect(confirmed.state.combatants['p1'].currentHp).toBe(7);
    vi.advanceTimersByTime(450);
    expect(playback.displayState()?.activeCombatantId).toBe('e1');
    vi.advanceTimersByTime(250 + 350 + 250);
    expect(playback.cue()).toEqual({ kind: 'damage', targetIds: ['p1'], label: '−3' });
    expect(hp()).toBe(7);
    expect(done).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(done).toHaveBeenCalledOnce();
    expect(playback.displayState()?.activeCombatantId).toBe('p3');
    expect(playback.displayState()?.combatants).toEqual(confirmed.state.combatants);
    expect(playback.displayState()?.combatants['p1']).not.toBe(confirmed.state.combatants['p1']);
    expect(playback.displayState()?.initiativeOrder).not.toBe(confirmed.state.initiativeOrder);
    expect(initial.state.combatants['p1'].currentHp).toBe(5);
    expect(messages()).toEqual([
      'Lyra utiliza Curación sobre Dario',
      'Lyra consume 1 espacio de nivel 1',
      'Dario recupera 5 HP',
      'Fin del turno de Lyra',
      'Turno de Goblin 1',
      'Goblin 1 utiliza Mordisco sobre Dario',
      'Goblin 1 acierta contra Dario',
      'Dario recibe 3 de daño',
      'Fin del turno de Goblin 1',
      'Turno de Aldren',
    ]);
  });

  it('skips directly from the intermediate 10 HP to 7, preserving the visible entries', () => {
    const confirmed = healAndBite();
    const done = vi.fn();
    playback.sync(combatFixture());
    playback.play(confirmed, done);
    vi.advanceTimersByTime(350);
    expect(hp()).toBe(10);
    const prefix = playback.log();
    playback.skip();
    expect(hp()).toBe(7);
    expect(confirmed.version).toBe(1);
    expect(playback.log().slice(0, prefix.length)).toEqual(prefix);
    expect(playback.log()).toHaveLength(confirmed.events.length);
    expect(done).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([0, 1050, 2299])(
    'skips repeatedly at %i ms without dropping or duplicating entries',
    (elapsed) => {
      const confirmed = healAndBite();
      const done = vi.fn();
      playback.sync(combatFixture());
      playback.play(confirmed, done);
      vi.advanceTimersByTime(elapsed);
      expect(done).not.toHaveBeenCalled();
      playback.skip();
      playback.skip();
      expect(vi.getTimerCount()).toBe(0);
      vi.runAllTimers();
      expect(done).toHaveBeenCalledOnce();
      expect(playback.cue()).toBeNull();
      expect(playback.message()).toBe('');
      expect(messages().at(-1)).toBe('Turno de Aldren');
      expect(playback.log()).toHaveLength(confirmed.events.length);
      expect(new Set(playback.log().map((entry) => entry.id)).size).toBe(confirmed.events.length);
    },
  );

  it('uses the confirmed creation baseline when enemies act first, without a second subtraction', () => {
    const created = combatFixture({
      events: [
        { type: 'INITIATIVE_ROLLED', actorId: 'e1', roll: 18, modifier: 2, total: 20 },
        { type: 'ROUND_STARTED', round: 1 },
        { type: 'TURN_STARTED', actorId: 'e1', round: 1 },
        { type: 'ABILITY_USED', ...bite, targetIds: ['p1'] },
        { ...damage, remainingHp: 5 },
        { type: 'TURN_ENDED', actorId: 'e1', round: 1 },
        { type: 'TURN_STARTED', actorId: 'p2', round: 1 },
      ],
    });
    created.state.initiativeOrder = ['e1', 'p2', 'p3', 'p1', 'e2'];
    created.state.turnIndex = 1;
    created.state.combatants['e1'].initiative = 20;
    created.state.combatants['p2'].resources['spell_slot_1'].current = 1;
    playback.play(created, vi.fn());
    expect(playback.displayState()?.activeCombatantId).toBeNull();
    expect(hp()).toBe(5);
    expect(playback.displayState()?.combatants['p2'].resources['spell_slot_1'].current).toBe(1);
    vi.advanceTimersByTime(400 + 300);
    expect(playback.displayState()?.activeCombatantId).toBe('e1');
    vi.advanceTimersByTime(250 + 350);
    expect(playback.cue()?.label).toBe('−3');
    expect(hp()).toBe(5);
    vi.runAllTimers();
    expect(hp()).toBe(5);
    expect(playback.displayState()?.activeCombatantId).toBe('p2');
  });

  it('shows and removes an effect by id, synchronizing armor only on completion', () => {
    const confirmed = combatFixture({ events: [applied] });
    confirmed.state.combatants['p1'].effects = [protect];
    confirmed.state.combatants['p1'].effectiveArmorClass = 18;
    playback.sync(combatFixture());
    playback.play(confirmed, vi.fn());
    const dario = () => playback.displayState()?.combatants['p1'];
    expect(dario()?.effects).toEqual([protect]);
    expect(dario()?.effects[0]).not.toBe(protect);
    expect(dario()?.effectiveArmorClass).toBe(16);
    vi.runAllTimers();
    expect(dario()?.effectiveArmorClass).toBe(18);
    playback.play(
      combatFixture({ events: [{ type: 'EFFECT_EXPIRED', targetId: 'p1', effectId: 'shield' }] }),
      vi.fn(),
    );
    expect(dario()?.effects).toEqual([]);
    expect(dario()?.effectiveArmorClass).toBe(18);
    expect(playback.message()).toBe('Expira Protección sobre Dario');
    vi.runAllTimers();
    expect(dario()?.effectiveArmorClass).toBe(16);
  });

  it('does not duplicate a preexisting effect or infer ticks at the end of a turn', () => {
    const confirmed = combatFixture({
      events: [
        applied,
        { type: 'TURN_ENDED', actorId: 'p1', round: 1 },
        { type: 'ROUND_STARTED', round: 2 },
      ],
    });
    confirmed.state.round = 2;
    confirmed.state.combatants['p1'].effects = [{ ...protect, remainingTurns: 1 }];
    playback.play(confirmed, vi.fn());
    vi.advanceTimersByTime(300);
    expect(playback.displayState()?.round).toBe(2);
    expect(playback.displayState()?.activeCombatantId).toBeNull();
    expect(playback.displayState()?.combatants['p1'].effects).toEqual([protect]);
    vi.runAllTimers();
    expect(playback.displayState()?.combatants['p1'].effects).toEqual(
      confirmed.state.combatants['p1'].effects,
    );
  });

  it('keeps defeated combatants in initiative and reveals the result only at the end', () => {
    const confirmed = combatFixture({
      status: 'VICTORY',
      availableActions: [],
      events: [
        {
          ...damage,
          actorId: 'p1',
          abilityId: 'sword-strike',
          targetId: 'e1',
          damageType: 'SLASHING',
          rolls: [4],
          modifier: 3,
          amount: 7,
          remainingHp: 0,
        },
        { type: 'COMBATANT_DEFEATED', targetId: 'e1' },
        { type: 'COMBAT_ENDED', outcome: 'VICTORY' },
      ],
    });
    confirmed.state = {
      ...confirmed.state,
      activeCombatantId: null,
      outcome: 'VICTORY',
      phase: 'FINISHED',
    };
    confirmed.state.combatants['e1'].currentHp = 0;
    confirmed.state.combatants['e2'].currentHp = 0;
    const done = vi.fn();
    playback.play(confirmed, done);
    vi.advanceTimersByTime(450);
    expect(playback.displayState()?.combatants['e1'].currentHp).toBe(0);
    expect(playback.displayState()?.initiativeOrder).toContain('e1');
    expect(playback.cue()?.kind).toBe('defeat');
    expect(messages()).not.toContain('Victoria');
    expect(done).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(messages().at(-1)).toBe('Victoria');
    expect(done).toHaveBeenCalledOnce();
  });

  it('plays twice as fast from the start', () => {
    playback.setSpeed(2);
    playback.sync(combatFixture());
    playback.play(healAndBite(), vi.fn());
    vi.advanceTimersByTime(174);
    expect(hp()).toBe(5);
    vi.advanceTimersByTime(1);
    expect(hp()).toBe(10);
  });

  it('applies speed changes to subsequent steps, then drains instantly', () => {
    const done = vi.fn();
    const response = healAndBite();
    playback.sync(combatFixture());
    playback.play(response, done);
    vi.advanceTimersByTime(100);
    playback.setSpeed(2);
    vi.advanceTimersByTime(249);
    expect(hp()).toBe(5);
    vi.advanceTimersByTime(225);
    expect(hp()).toBe(10);
    expect(playback.displayState()?.activeCombatantId).toBe('p2');
    vi.advanceTimersByTime(1);
    expect(playback.displayState()?.activeCombatantId).toBe('e1');
    playback.setSpeed('instant');
    expect(hp()).toBe(7);
    expect(done).toHaveBeenCalledOnce();
    expect(playback.log()).toHaveLength(response.events.length);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('drains instantly with no clock and keeps log notices on same-combat sync', () => {
    playback.setSpeed('instant');
    playback.sync(combatFixture());
    const response = healAndBite();
    const done = vi.fn();
    playback.play(response, done);
    expect(done).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(playback.log()).toHaveLength(response.events.length);
    playback.sync(response);
    playback.addNotice('Actualizado');
    expect(playback.log()).toHaveLength(response.events.length + 1);
    expect(messages().at(-1)).toBe('Actualizado');
    playback.reset();
    expect(playback.speed()).toBe('instant');
    expect(playback.log()).toEqual([]);
    expect(playback.displayState()).toBeNull();
  });

  it('syncs silently on recovery and introduces no artificial waits for empty events', () => {
    playback.sync(healAndBite());
    expect(messages()).toEqual([]);
    const done = vi.fn();
    playback.play(combatFixture(), done);
    expect(done).toHaveBeenCalledOnce();
    expect(hp()).toBe(5);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('discards delayed callbacks from an older generation even if the page is reused', () => {
    const timer = vi.spyOn(globalThis, 'setTimeout');
    const oldDone = vi.fn();
    const newDone = vi.fn();
    playback.play(healAndBite(), oldDone);
    const stale = timer.mock.calls.at(-1)?.[0];
    if (typeof stale !== 'function') throw new Error('Expected a pending callback');
    playback.play(
      combatFixture({ combatId: 'new', events: [{ type: 'ROUND_STARTED', round: 1 }] }),
      newDone,
    );
    stale();
    expect(oldDone).not.toHaveBeenCalled();
    expect(newDone).not.toHaveBeenCalled();
    expect(messages()).toEqual(['Comienza la ronda 1']);
    expect(vi.getTimerCount()).toBe(1);
    vi.runAllTimers();
    expect(newDone).toHaveBeenCalledOnce();
    expect(hp()).toBe(5);
  });

  it('cancels the timer on resync without accepting a stale finish', () => {
    const done = vi.fn();
    playback.play(healAndBite(), done);
    playback.sync(combatFixture({ combatId: 'new' }));
    expect(vi.getTimerCount()).toBe(0);
    playback.skip();
    vi.runAllTimers();
    expect(done).not.toHaveBeenCalled();
    expect(playback.log()).toEqual([]);
    expect(hp()).toBe(5);
  });

  it('destroys the queue with its injector, cancelling active indicators and callbacks', () => {
    const done = vi.fn();
    playback.play(healAndBite(), done);
    expect(vi.getTimerCount()).toBe(1);
    injector.destroy();
    expect(vi.getTimerCount()).toBe(0);
    vi.runAllTimers();
    expect(done).not.toHaveBeenCalled();
    expect(playback.cue()).toBeNull();
    expect(playback.displayState()).toBeNull();
    expect(playback.log()).toEqual([]);
  });
});
