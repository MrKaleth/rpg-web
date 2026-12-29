import type { CombatEvent } from '../models/combat.model';
import { combatFixture } from '../testing/combat.fixture';
import { presentEvents } from './combat-event-presenter';

describe('presentEvents', () => {
  const state = combatFixture().state;
  const show = (...events: CombatEvent[]) =>
    presentEvents(events, state, new Map([['arcane-blast', 'Explosión arcana']]));

  it('groups initiative without losing individual totals or applying extra waits', () => {
    const steps = show(
      { type: 'INITIATIVE_ROLLED', actorId: 'p1', roll: 12, modifier: 0, total: 12 },
      { type: 'INITIATIVE_ROLLED', actorId: 'e1', roll: 14, modifier: 2, total: 16 },
      { type: 'ROUND_STARTED', round: 1 },
    );
    expect(steps).toHaveLength(2);
    expect(steps[0].cue?.kind).toBe('initiative');
    expect(steps.flatMap((step) => step.entries.map((entry) => entry.kind))).toEqual([
      'initiative',
      'initiative',
      'round',
    ]);
    expect(steps[0].entries.map((row) => row.detail)).toEqual([
      'd20 (12) + 0 = 12',
      'd20 (14) + 2 = 16',
    ]);
    expect(steps[1].message).toBe('Comienza la ronda 1');
  });

  it.each([
    { roll: 20, hit: true, critical: true, kind: 'critical', message: 'logra un impacto crítico' },
    { roll: 18, hit: true, critical: false, kind: 'attack', message: 'acierta' },
    { roll: 7, hit: false, critical: false, kind: 'miss', message: 'falla' },
  ])(
    'uses the confirmed $kind result and preserves the attack breakdown',
    ({ roll, hit, critical, kind, message }) => {
      const [step] = show({
        type: 'ATTACK_ROLLED',
        actorId: 'p1',
        targetId: 'e1',
        abilityId: 'sword-strike',
        roll,
        modifier: -1,
        total: roll - 1,
        armorClass: 13,
        hit,
        critical,
      });
      expect(step.entries[0]).toMatchObject({
        kind: kind === 'attack' ? 'hit' : kind,
        message: `Dario ${message} contra Goblin 1`,
        detail: `d20 (${roll}) − 1 = ${roll - 1} contra CA 13`,
      });
      expect(step.cue).toMatchObject({ kind, targetIds: ['e1'] });
    },
  );

  it('keeps all area targets and separates each save from effective damage', () => {
    const action = { actorId: 'p3', abilityId: 'arcane-blast' };
    const steps = show(
      { type: 'ABILITY_USED', ...action, targetIds: ['e1', 'e2'] },
      { type: 'RESOURCE_SPENT', ...action, resourceId: 'spell_slot_1', amount: 1, remaining: 1 },
      {
        type: 'SAVING_THROW_ROLLED',
        ...action,
        targetId: 'e1',
        attribute: 'dexterity',
        roll: 15,
        modifier: 2,
        total: 17,
        dc: 13,
        success: true,
      },
      {
        type: 'SAVING_THROW_ROLLED',
        ...action,
        targetId: 'e2',
        attribute: 'dexterity',
        roll: 4,
        modifier: 2,
        total: 6,
        dc: 13,
        success: false,
      },
      {
        type: 'DAMAGE_DEALT',
        ...action,
        targetId: 'e1',
        damageType: 'ARCANE',
        rolls: [5, 4],
        modifier: 0,
        halved: true,
        amount: 4,
        remainingHp: 3,
      },
      {
        type: 'DAMAGE_DEALT',
        ...action,
        targetId: 'e2',
        damageType: 'ARCANE',
        rolls: [5, 4],
        modifier: 0,
        halved: false,
        amount: 7,
        remainingHp: 0,
      },
    );
    expect(steps).toHaveLength(5);
    expect(steps.flatMap((step) => step.entries.map((entry) => entry.kind))).toEqual([
      'action',
      'info',
      'save',
      'save',
      'damage',
      'damage',
    ]);
    expect(steps[0].message).toBe('Aldren utiliza Explosión arcana sobre Goblin 1, Goblin 2');
    expect(steps[0].cue?.targetIds).toEqual(['e1', 'e2']);
    expect(steps[0].entries[1].detail).toContain('1');
    expect(steps[1].message).toBe('Goblin 1 supera la salvación de Destreza');
    expect(steps[1].entries[0].detail).toBe('d20 (15) + 2 = 17 contra CD 13');
    expect(steps[2].message).toContain('Goblin 2 falla');
    expect(steps[3].entries[0].detail).toContain('a la mitad');
    expect(steps[4].message).toBe('Goblin 2 recibe 7 de daño');
    expect(steps[4].entries[0].segments).toContainEqual({ text: '7 de daño', emphasis: 'amount' });
    // No se conoce el número de caras. La tirada y el daño efectivo no forman una igualdad.
    expect(steps[4].entries[0].detail).toBe('Dados (5 + 4) + 0 · Daño arcano · 0 HP restantes');
  });

  it('distinguishes turn boundaries, effect changes and defeats in the original event order', () => {
    const steps = show(
      { type: 'TURN_STARTED', actorId: 'p2', round: 2 },
      {
        type: 'EFFECT_APPLIED',
        actorId: 'p2',
        targetId: 'p1',
        abilityId: 'protect',
        effect: {
          id: 'buff',
          sourceId: 'p2',
          abilityId: 'protect',
          stat: 'ARMOR_CLASS',
          value: 2,
          remainingTurns: 2,
        },
      },
      { type: 'TURN_ENDED', actorId: 'p2', round: 2 },
      { type: 'EFFECT_EXPIRED', targetId: 'p1', effectId: 'buff' },
      { type: 'COMBATANT_DEFEATED', targetId: 'e1' },
      { type: 'COMBAT_ENDED', outcome: 'VICTORY' },
    );
    const entries = steps.flatMap((step) => step.entries);
    expect(entries.map((entry) => entry.kind)).toEqual([
      'turn',
      'effect',
      'turn-end',
      'expired',
      'defeat',
      'result',
    ]);
    expect(entries[1].detail).toContain('2 turnos');
    expect(entries[3].message).toBe('Expira Protección sobre Dario');
    expect(entries[3].detail).toBeUndefined();
    expect(entries[4].detail).toBeUndefined();
  });

  it('marks a skill by its metadata even when its name resembles another event', () => {
    const [step] = presentEvents(
      [{ type: 'ABILITY_USED', actorId: 'p2', abilityId: 'custom', targetIds: ['p1'] }],
      state,
      new Map([['custom', 'Impacto crítico']]),
    );
    expect(step.entries[0].kind).toBe('action');
    expect(step.entries[0].segments).toContainEqual({
      text: 'Impacto crítico',
      emphasis: 'ability',
    });
    expect(step.entries[0].detail).toBeUndefined();
    expect(step.entries[0].segments?.map((part) => part.text).join('')).toBe(step.message);
  });

  it('reports the spent quantity and the actual spell level without inferring capacity', () => {
    const [step] = show({
      type: 'RESOURCE_SPENT',
      actorId: 'p2',
      abilityId: 'custom',
      resourceId: 'spell_slot_3',
      amount: 2,
      remaining: 0,
    });
    expect(step.entries[0].message).toBe('Lyra consume 2 espacios de nivel 3');
    expect(step.entries[0].detail).toBe('Cantidad restante · 0');
  });

  it('uses narrative fallbacks when names, targets, dice or effect information are missing', () => {
    const steps = show(
      { type: 'ABILITY_USED', actorId: 'e1', abilityId: 'unlisted', targetIds: [] },
      { type: 'EFFECT_EXPIRED', targetId: 'p1', effectId: 'private-id' },
      {
        type: 'HEALING_APPLIED',
        actorId: 'p2',
        targetId: 'p1',
        abilityId: 'heal',
        rolls: [],
        modifier: 0,
        amount: 0,
        remainingHp: 12,
      },
      { type: 'COMBAT_ENDED', outcome: 'DEFEAT' },
    );
    expect(steps.map((step) => step.message)).toEqual([
      'Goblin 1 utiliza una habilidad',
      'Expira un efecto sobre Dario',
      'Dario recupera 0 HP',
      'Derrota',
    ]);
    expect(steps[2].entries[0].detail).not.toContain('Dados');
    expect(steps[2].entries[0].kind).toBe('heal');
    expect(steps[2].entries[0].segments).toContainEqual({ text: '0 HP', emphasis: 'amount' });
  });
});
