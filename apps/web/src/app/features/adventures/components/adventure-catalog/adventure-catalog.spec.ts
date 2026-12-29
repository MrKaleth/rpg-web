import { TestBed } from '@angular/core/testing';
import { adventureFixture, trainingFixture } from '../../testing/adventure.fixture';
import { AdventureCatalog } from './adventure-catalog';

describe('AdventureCatalog', () => {
  it('distinguishes training and adventures, passing only the selected identifier', () => {
    const fixture = TestBed.createComponent(AdventureCatalog);
    const entries = [trainingFixture(), adventureFixture()];
    fixture.componentRef.setInput('adventures', entries);
    fixture.componentRef.setInput('canStart', true);
    const select = vi.fn();
    fixture.componentInstance.start.subscribe(select);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const cards = page.querySelectorAll('article');
    expect(cards).toHaveLength(2);
    expect(cards[0].querySelector('.no-reward')?.textContent).toBe('Sin recompensas');
    expect(cards[0].querySelector('app-reward-preview')).toBeNull();
    expect(cards[1].textContent).toContain('Recompensa prevista');
    expect(cards[1].querySelector('.gold')?.textContent).toContain('25 de oro para el grupo');
    expect(cards[1].querySelector('.xp')?.textContent).toContain('100 XP por personaje');
    expect(page.textContent).not.toContain('Recompensas obtenidas');
    for (const [index, entry] of entries.entries()) {
      const card = cards[index];
      expect(card.querySelector('h2')?.textContent).toBe(entry.name);
      expect(card.textContent).toContain(entry.description);
      expect(card.textContent).toContain(index === 0 ? 'Práctica' : 'Aventura');
      expect(card.textContent).toContain(index === 0 ? '1 encuentro' : '2 encuentros');
      expect(card.querySelector('img')?.getAttribute('alt')).toBe('');
      card.querySelector('button')?.click();
      expect(select).toHaveBeenLastCalledWith(entry.adventureId);
    }
    fixture.componentRef.setInput('canStart', false);
    fixture.componentRef.setInput('startingId', entries[1].adventureId);
    fixture.detectChanges();
    const buttons = page.querySelectorAll('button:disabled');
    expect(buttons).toHaveLength(2);
    expect(buttons[0].textContent).toContain('Iniciar entrenamiento');
    expect(buttons[1].textContent).toContain('Iniciando');
  });

  it('presents the supplied preview independently of the adventure identifier', () => {
    const fixture = TestBed.createComponent(AdventureCatalog);
    const other = Object.freeze({
      ...adventureFixture(),
      adventureId: 'forgotten-forest',
      name: 'El bosque olvidado',
      rewardPreview: Object.freeze({ gold: 37, xpPerCharacter: 851 }),
    });
    fixture.componentRef.setInput('adventures', [
      other,
      { ...adventureFixture(), rewardPreview: null },
    ]);
    fixture.componentRef.setInput('canStart', true);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const [rewarded, free] = page.querySelectorAll('article');
    expect(rewarded.textContent).toContain('37 de oro para el grupo');
    expect(rewarded.textContent).toContain('851 XP por personaje');
    expect(rewarded.querySelectorAll('app-reward-icon svg[aria-hidden=true]')).toHaveLength(2);
    expect(free.textContent).toContain('Sin recompensas');
    expect(free.querySelector('.gold,.xp')).toBeNull();
  });
});
