import { TestBed } from '@angular/core/testing';
import type { UseAbility } from '../../models/combat.model';
import { combatFixture } from '../../testing/combat.fixture';
import { abilityIcon, CombatActionPanel } from './combat-action-panel';

describe('Combat ability icons', () => {
  const spell: UseAbility = {
    type: 'USE_ABILITY',
    abilityId: 'unknown-spell',
    targetIds: ['e1'],
    ability: {
      category: 'SPELL',
      targeting: 'SINGLE_ENEMY',
      name: 'Curación',
      description: 'Escudo protector',
      actionCost: 'ACTION',
      resourceCost: null,
    },
  };
  it('depends on the published category and scope, ignoring names, descriptions and ids', () => {
    const renamed = {
      ...spell,
      abilityId: 'sun',
      ability: { ...spell.ability, name: 'Espadazo', description: 'Todo el grupo' },
    };
    expect(abilityIcon(spell.ability)).toBe('bolt');
    expect(abilityIcon(renamed.ability)).toBe(abilityIcon(spell.ability));
    expect(abilityIcon({ ...spell.ability, category: 'WEAPON' })).toBe('sword');
    expect(abilityIcon({ ...spell.ability, targeting: 'SINGLE_ALLY' })).toBe('ally');
    expect(abilityIcon({ ...spell.ability, targeting: 'ALL_ENEMIES' })).toBe('area');
    expect(abilityIcon({ ...spell.ability, targeting: 'ALL_ALLIES' })).toBe('area');
  });
  it('uses a neutral symbol when there is no reliable distinction', () => {
    expect(abilityIcon({})).toBe('star');
    expect(abilityIcon({ category: 'SPELL' })).toBe('star');
    expect(abilityIcon({ category: 'CLASS_FEATURE', targeting: 'SELF' })).toBe('star');
    expect(abilityIcon({ category: 'SPELL', targeting: 'SELF' })).toBe('star');
  });
  it('shares the ally motif and identifies a resource cost separately', () => {
    const fixture = TestBed.createComponent(CombatActionPanel);
    const ally: UseAbility = {
      ...spell,
      ability: { ...spell.ability, targeting: 'SINGLE_ALLY' },
      targetIds: ['p1'],
    };
    const paid = {
      ...ally,
      abilityId: 'another',
      ability: { ...ally.ability, resourceCost: { resourceId: 'spell_slot_3', amount: 2 } },
    };
    fixture.componentRef.setInput('actor', combatFixture().state.combatants['p2']);
    fixture.componentRef.setInput('abilities', [ally, paid]);
    fixture.componentRef.setInput('selected', null);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const [first, second] = element.querySelectorAll('button');
    const icons = (button: HTMLButtonElement) =>
      Array.from(button.querySelectorAll('use'), (use) => use.getAttribute('href'));
    expect(icons(first)).toEqual(['combat/icons.svg#ally']);
    expect(icons(second)).toEqual([...icons(first), 'combat/icons.svg#gem']);
    expect(second.getAttribute('aria-label')).toContain('2 espacios de nivel 3');
    expect(second.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
  });
});
