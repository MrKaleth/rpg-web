import { TestBed } from '@angular/core/testing';
import { combatFixture } from '../../testing/combat.fixture';
import { resourcesOf } from '../../resource-presentation';
import { ResourceCounter } from './resource-counter';

describe('ResourceCounter', () => {
  function show(current: number, max: number, id = 'spell_slot_1') {
    const pool = Object.freeze({ current, max });
    const actor = {
      ...combatFixture().state.combatants['p2'],
      resources: Object.freeze({ [id]: pool }),
    };
    const fixture = TestBed.createComponent(ResourceCounter);
    fixture.componentRef.setInput('resource', resourcesOf(actor)[0]);
    fixture.detectChanges();
    expect(pool).toEqual({ current, max });
    const element: HTMLElement = fixture.nativeElement;
    return element;
  }
  it.each([
    [1, 1, 'Espacio de nivel 1', '1 espacio de nivel 1 disponible de 1'],
    [2, 2, 'Espacios de nivel 1', '2 espacios de nivel 1 disponibles de 2'],
    [1, 2, 'Espacios de nivel 1', '1 espacio de nivel 1 disponible de 2'],
    [0, 2, 'Espacios de nivel 1', '0 espacios de nivel 1 disponibles de 2'],
  ] as const)(
    'shows %i/%i with one accessible phrase and silent markers',
    (current, max, label, description) => {
      const el = show(current, max);
      expect(el.querySelector('.sr-only')?.textContent.trim()).toBe(description);
      const counter = el.querySelector('[aria-hidden=true]');
      expect(counter?.textContent).toContain(label);
      expect(counter?.textContent).toContain(current + '/' + max);
      expect(counter?.querySelectorAll('svg.full')).toHaveLength(current);
      expect(counter?.querySelectorAll('svg:not(.full)')).toHaveLength(max - current);
    },
  );
  it('uses the supplied level and never generates a row of thousands of markers', () => {
    const el = show(7, 3000, 'spell_slot_4');
    expect(el.textContent).toContain('Espacios de nivel 4');
    expect(el.textContent).toContain('7/3000');
    expect(el.querySelector('svg')).toBeNull();
  });
  it('leaves empty pools absent and does not invent levels for unknown resources', () => {
    expect(resourcesOf(combatFixture().state.combatants['p1'])).toEqual([]);
    const el = show(1, 3, 'other');
    expect(el.textContent).toContain('1 recurso disponible de 3');
    expect(el.textContent).not.toContain('nivel');
    expect(el.querySelectorAll('svg')).toHaveLength(3);
  });
});
