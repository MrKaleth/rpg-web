import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { runFixture, trainingFixture } from '../../testing/adventure.fixture';
import { AdventureResult } from './adventure-result';

describe('AdventureResult', () => {
  function render(run = runFixture('COMPLETED')) {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(AdventureResult);
    fixture.componentRef.setInput('run', run);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    return page;
  }
  it.each([
    ['COMPLETED', 'Aventura completada', '2 de 2'],
    ['FAILED', 'Aventura fallida', '1 de 2'],
    ['ABANDONED', 'Aventura abandonada', '0 de 2'],
  ] as const)('reports %s and offers only the catalog link', (phase, heading, summary) => {
    const page = render(runFixture(phase));
    expect(page.querySelector('h2')?.textContent.trim()).toBe(heading);
    expect(page.textContent).toContain(summary);
    expect(page.querySelector('button')).toBeNull();
    expect(page.querySelector('a')?.getAttribute('href')).toBe('/adventures');
    if (phase !== 'COMPLETED') {
      expect(page.querySelector('.receipt')).toBeNull();
      expect(page.textContent).not.toMatch(/oro|XP/);
    }
  });

  it('lists the confirmed grants, including a fallen participant, with no claim action', () => {
    const run = runFixture('COMPLETED');
    const page = render({
      ...run,
      party: run.party.map((member, index) => (index === 2 ? { ...member, currentHp: 0 } : member)),
    });
    expect(page.querySelector('.receipt h3')?.textContent).toBe('Recompensas obtenidas');
    expect(page.querySelector('.receipt .gold')?.textContent).toContain('+25 de oro para el grupo');
    expect(Array.from(page.querySelectorAll('.grant dt'), (dt) => dt.textContent.trim())).toEqual([
      'Dario',
      'Lyra',
      'Aldren',
    ]);
    expect(Array.from(page.querySelectorAll('.grant dd'), (dd) => dd.textContent.trim())).toEqual([
      '+100 XP',
      '+100 XP',
      '+100 XP',
    ]);
    expect(page.querySelectorAll('.receipt svg[aria-hidden=true]')).toHaveLength(4);
    expect(page.querySelector('button,[aria-live]')).toBeNull();
  });

  it('uses the historical names and individual amounts in the receipt without consulting the party or preview', () => {
    const run = runFixture('COMPLETED');
    const receipt = run.grantedRewards;
    if (!receipt) throw new Error('Expected a granted reward fixture');
    const names = ['Aurora del Valle de las Siete Lunas', 'Darío II', 'Z'.repeat(50)];
    const amounts = [419, 713, 2147483647];
    const historical = Object.freeze({
      ...receipt,
      gold: 3581,
      experienceGrants: receipt.experienceGrants.map((grant, index) =>
        Object.freeze({
          ...grant,
          characterName: names[index],
          xp: amounts[index],
        }),
      ),
    });
    const page = render({
      ...run,
      adventureId: 'frozen-peak',
      contentVersion: '3.7.1',
      grantedRewards: historical,
    });
    expect(page.textContent).toContain('+3581 de oro para el grupo');
    expect(page.textContent).not.toMatch(/Dario|Lyra|Aldren|\+25 de oro|\+100 XP/);
    expect(Array.from(page.querySelectorAll('.grant dt'), (dt) => dt.textContent.trim())).toEqual(
      names,
    );
    expect(Array.from(page.querySelectorAll('.grant dd'), (dd) => dd.textContent.trim())).toEqual(
      amounts.map((amount) => '+' + amount + ' XP'),
    );
    for (const grant of historical.experienceGrants)
      expect(page.textContent).not.toContain(grant.characterId);
  });

  it.each(['historical', 'training'])(
    'keeps a completed %s result free of reward panels',
    (kind) => {
      const original = {
        ...runFixture('COMPLETED'),
        contentVersion: '1.0.0',
        rewardPreview: null,
        grantedRewards: null,
      };
      const page = render(
        kind === 'historical'
          ? original
          : { ...original, ...trainingFixture(), completedEncounters: 1 },
      );
      expect(page.textContent).toContain('Aventura completada');
      expect(page.querySelector('.receipt,app-reward-preview')).toBeNull();
      expect(page.textContent).not.toMatch(/recompensas|oro|XP/i);
      expect(page.querySelector('a')?.getAttribute('href')).toBe('/adventures');
    },
  );
});
