import { TestBed } from '@angular/core/testing';
import type { CombatLogEntry } from '../../models/combat.model';
import { CombatLog } from './combat-log';

describe('CombatLog', () => {
  const turn: CombatLogEntry = { id: 1, kind: 'turn', message: 'Turno de Lyra' };
  const roll: CombatLogEntry = {
    id: 2,
    kind: 'hit',
    message: 'Lyra acierta contra Goblin 1',
    detail: 'd20 (15) + 3 = 18 contra CA 13',
  };
  const damage: CombatLogEntry = { id: 3, kind: 'damage', message: 'Goblin 1 recibe 4 de daño' };

  function create(entries: CombatLogEntry[]) {
    const fixture = TestBed.createComponent(CombatLog);
    const root: HTMLElement = fixture.nativeElement;
    const render = (rows: CombatLogEntry[]) => {
      fixture.componentRef.setInput('entries', rows);
      fixture.detectChanges();
    };
    render(entries);
    return { root, render, fixture };
  }

  it('renders only the session log, retaining open details as later events arrive', () => {
    const { root, render } = create([]);
    expect(root.querySelector('li')).toBeNull();
    expect(root.textContent).toContain('esta sesión');
    render([turn, roll]);
    const details = root.querySelector('details');
    expect(root.querySelectorAll('details')).toHaveLength(1);
    expect(details?.open).toBe(false);
    details?.querySelector('summary')?.click();
    expect(details?.open).toBe(true);
    expect(details?.textContent).toContain(roll.detail);
    render([turn, roll, damage]);
    expect(root.querySelector('details')).toBe(details);
    expect(root.querySelector('details')?.open).toBe(true);
    expect(root.querySelector('li:last-child')?.textContent).toContain(damage.message);
  });

  it('emphasizes participant names and confirmed amounts without duplicating the narrative', () => {
    const { root } = create([
      {
        ...damage,
        detail: 'Dados (1) + 3 · Daño cortante · 3 HP restantes',
        segments: [
          { text: 'Goblin 1', emphasis: 'name' },
          { text: ' recibe ' },
          { text: '4 de daño', emphasis: 'amount' },
        ],
      },
    ]);
    expect(root.querySelector('summary > span')?.textContent?.trim()).toBe(damage.message);
    expect(Array.from(root.querySelectorAll('strong'), (node) => node.textContent)).toEqual([
      'Goblin 1',
      '4 de daño',
    ]);
    expect(root.querySelector('[aria-live]')).toBeNull();
  });

  it('connects the mobile toggle to the history and announces its expanded state', () => {
    const { root, fixture } = create([turn]);
    const button = root.querySelector('button');
    const history = root.querySelector('[role="region"]');
    expect(button?.getAttribute('aria-controls')).toBe(history?.id);
    expect(button?.getAttribute('aria-expanded')).toBe('false');
    button?.click();
    fixture.detectChanges();
    expect(button?.getAttribute('aria-expanded')).toBe('true');
    expect(history?.classList.contains('expanded')).toBe(true);
    button?.click();
    fixture.detectChanges();
    expect(history?.classList.contains('expanded')).toBe(false);
  });

  it('follows new entries only while reading the end and resets for another combat', () => {
    const { root, render } = create([]);
    const history = root.querySelector<HTMLElement>('[role="region"]');
    if (!history) throw new Error('Missing scroll region');
    let height = 200;
    Object.defineProperties(history, {
      scrollHeight: { get: () => height },
      clientHeight: { value: 100 },
      scrollTop: {
        get: () => position,
        set: (value: number) => {
          position = Math.min(value, height - 100);
        },
      },
    });
    let position = 0;
    render([turn]);
    expect(position).toBe(100);
    history.scrollTop = 15;
    history.dispatchEvent(new Event('scroll'));
    height += 50;
    render([turn, roll]);
    expect(position).toBe(15);
    history.scrollTop = 150;
    history.dispatchEvent(new Event('scroll'));
    height += 50;
    render([turn, roll, damage]);
    expect(position).toBe(200);
    history.scrollTop = 30;
    history.dispatchEvent(new Event('scroll'));
    render([{ ...turn, id: 4 }]);
    expect(position).toBe(200);
  });
});
