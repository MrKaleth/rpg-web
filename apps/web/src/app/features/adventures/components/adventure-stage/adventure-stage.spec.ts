import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { runFixture } from '../../testing/adventure.fixture';
import { AdventureStage } from './adventure-stage';

describe('AdventureStage', () => {
  function render(run = runFixture('BETWEEN_ENCOUNTERS')) {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(AdventureStage);
    fixture.componentRef.setInput('run', run);
    fixture.componentRef.setInput('ready', true);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    return { fixture, page };
  }

  it('shows current HP, depleted slots and the preview provided by the server', () => {
    const { page } = render();
    expect(page.textContent).toContain('Encuentro superado');
    expect(page.textContent).toContain('Patrulla de goblins');
    expect(page.textContent).toContain('El jefe de la guarida');
    const preview = page.querySelector('app-reward-preview');
    expect(preview?.textContent).toContain('Solo al completar la aventura');
    expect(preview?.textContent).toContain('25 de oro para el grupo');
    expect(preview?.textContent).toContain('100 XP por personaje');
    expect(page.textContent).not.toMatch(/Recompensas obtenidas|\+25|\+100/);
    const progress = page.querySelector('[aria-label="Encuentros superados"]');
    expect(progress?.getAttribute('aria-valuenow')).toBe('1');
    expect(progress?.getAttribute('aria-valuemax')).toBe('2');
    const [fighter, cleric, wizard] = page.querySelectorAll('li');
    expect(fighter.textContent).toContain('6/12 HP');
    expect(cleric.textContent).toContain('7/10 HP');
    expect(cleric.textContent).toContain('1 espacio de nivel 1 disponible de 2');
    expect(wizard.textContent).toContain('0/8 HP');
    expect(wizard.textContent).toContain('Caído');
    expect(wizard.textContent).toContain('Volverá con 1 HP al continuar');
    expect(wizard.textContent).toContain('0 espacios de nivel 1 disponibles de 2');
    expect(
      wizard.querySelector('[aria-label="Vida de Aldren"]')?.getAttribute('aria-valuenow'),
    ).toBe('0');
    expect(page.querySelectorAll('.recovery')).toHaveLength(1);
    expect(page.querySelector('a')).toBeNull();
  });

  it('preserves the original transition for historical runs without rewards', () => {
    const { page } = render({
      ...runFixture('BETWEEN_ENCOUNTERS'),
      contentVersion: '1.0.0',
      rewardPreview: null,
    });
    expect(page.querySelector('app-reward-preview,.receipt')).toBeNull();
    expect(page.textContent).toContain('Continuar aventura');
    expect(page.textContent).toContain('Volverá con 1 HP al continuar');
  });

  it('does not infer recovery or operations from HP, totals or encounter numbers', () => {
    const source = runFixture('BETWEEN_ENCOUNTERS');
    const { page } = render({
      ...source,
      party: source.party.map((member) => ({ ...member, nextHp: null })),
      operations: [],
    });
    expect(page.textContent).toContain('Caído');
    expect(page.querySelector('.recovery,button,a')).toBeNull();
  });

  it('links to the confirmed combat only while the attempt allows it', () => {
    const run = runFixture();
    const { fixture, page } = render(run);
    expect(page.textContent).toContain('Encuentro 1 de 2');
    expect(page.textContent).toContain('En combate');
    expect(page.querySelector('a')?.getAttribute('href')).toBe('/combat?id=' + run.activeCombatId);
    expect(page.querySelector('button')?.textContent).toContain('Abandonar aventura');
    fixture.componentRef.setInput('ready', false);
    fixture.detectChanges();
    expect(page.querySelector('button')?.disabled).toBe(true);
    expect(page.querySelector('a[href]')).toBeNull();
  });
});
