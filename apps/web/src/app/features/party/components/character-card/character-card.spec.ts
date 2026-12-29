import { TestBed } from '@angular/core/testing';
import type { Character } from '../../models/party.model';
import { heroFixture } from '../../testing/party.fixture';
import { CharacterCard } from './character-card';

function render(hero: Character): HTMLElement {
  const fixture = TestBed.createComponent(CharacterCard);
  fixture.componentRef.setInput('character', hero);
  fixture.detectChanges();
  return fixture.nativeElement;
}

describe('CharacterCard', () => {
  it.each([
    [0, 'Faltan 300 XP'],
    [100, 'Faltan 200 XP'],
    [200, 'Faltan 100 XP'],
    [299, 'Falta 1 XP'],
  ] as const)('reports accessible XP progress at %i XP', (xp, remaining) => {
    const card = render(heroFixture(1, xp));
    const bar = card.querySelector('[role=progressbar]');
    expect(bar?.getAttribute('aria-label')).toBe('Experiencia de Vera');
    expect(bar?.getAttribute('aria-valuemin')).toBe('0');
    expect(bar?.getAttribute('aria-valuenow')).toBe(String(xp));
    expect(bar?.getAttribute('aria-valuemax')).toBe('300');
    expect(bar?.getAttribute('aria-valuetext')).toBe(xp + ' de 300 XP');
    expect(card.querySelector('.experience dd')?.textContent.trim()).toBe(String(xp));
    expect(card.querySelector('.remaining strong')?.textContent).toBe('300 XP');
    expect(card.textContent).toContain(remaining + ' para el nivel 2');
    expect(card.querySelector('.milestone')).toBeNull();
  });

  it.each([300, 400, 900, 2_147_483_647])('shows %i XP at the cap without a next level', (xp) => {
    const card = render(heroFixture(2, xp));
    expect(card.querySelector('.class-line')?.textContent).toContain('Nivel 2');
    expect(card.querySelector('.experience dd')?.textContent.trim()).toBe(String(xp));
    const progress = card.querySelector('app-character-progress');
    expect(progress?.textContent).toContain('Nivel máximo disponible alcanzado');
    expect(progress?.textContent).toContain('La experiencia sigue acumulándose');
    expect(progress?.textContent).not.toMatch(/nivel 3|300|900|Falta|null|%|NaN/i);
    expect(card.querySelector('[role=progressbar],progress,.remaining')).toBeNull();
  });

  it.each(['cleric', 'wizard'] as const)(
    'displays maximum spell slots for both levels of %s',
    (classId) => {
      const first = render(heroFixture(1, 100, classId));
      const second = render(heroFixture(2, 300, classId));
      expect(first.querySelector('.capacity')?.textContent).toBe('Máximo de 2 espacios de nivel 1');
      expect(second.querySelector('.capacity')?.textContent).toBe(
        'Máximo de 3 espacios de nivel 1',
      );
      expect(second.querySelector('.capacity')?.textContent).not.toContain('disponible');
    },
  );

  it('uses the supplied level interval, cap, hit points and resource amounts', () => {
    const card = render({
      ...heroFixture(2, 550, 'wizard'),
      maxHp: 52,
      resourceLimits: { spell_slot_1: 1, spell_slot_2: 5 },
      progression: {
        levelCap: 5,
        isAtLevelCap: false,
        currentLevelExperience: 350,
        nextLevelExperience: 750,
        experienceToNextLevel: 200,
      },
    });
    const bar = card.querySelector('[role=progressbar]');
    expect(bar?.getAttribute('aria-valuemin')).toBe('350');
    expect(bar?.getAttribute('aria-valuenow')).toBe('550');
    expect(bar?.getAttribute('aria-valuemax')).toBe('750');
    expect(bar?.querySelector('span')?.style.width).toBe('50%');
    expect(card.textContent).toContain('Faltan 200 XP para el nivel 3');
    expect(card.querySelector('.remaining strong')?.textContent).toBe('750 XP');
    expect(card.querySelector('.stats dd')?.textContent.trim()).toBe('52');
    expect(Array.from(card.querySelectorAll('.capacity'), (node) => node.textContent)).toEqual([
      'Máximo de 1 espacio de nivel 1',
      'Máximo de 5 espacios de nivel 2',
    ]);
  });
});
