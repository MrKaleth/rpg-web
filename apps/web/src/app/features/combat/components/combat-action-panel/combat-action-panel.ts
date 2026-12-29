import { Component, computed, input, output } from '@angular/core';
import type { AbilityPresentation, CombatantResponse, UseAbility } from '../../models/combat.model';
import { resourceName } from '../../playback/combat-event-presenter';
import { resourcesOf } from '../combatant-presentation';

@Component({
  selector: 'app-combat-action-panel',
  templateUrl: './combat-action-panel.html',
  styleUrl: './combat-action-panel.scss',
})
export class CombatActionPanel {
  readonly actor = input.required<CombatantResponse>();
  readonly abilities = input.required<UseAbility[]>();
  readonly selected = input.required<UseAbility | null>();
  readonly target = input<string>();
  readonly ending = input(false);
  readonly canConfirm = input(false);
  readonly canEndTurn = input(false);
  readonly choose = output<string>();
  readonly confirm = output<void>();
  readonly cancelSelection = output<void>();
  readonly endTurn = output<void>();

  protected readonly icons = { WEAPON: 'sword', SPELL: 'star', CLASS_FEATURE: 'shield' };
  protected readonly resources = computed(() => resourcesOf(this.actor()));
  protected readonly instruction = computed(() => {
    if (this.ending()) return 'Terminarás el turno sin usar ninguna habilidad.';
    const use = this.selected();
    if (!use)
      return this.abilities().length
        ? 'Selecciona una habilidad'
        : 'Finaliza el turno para continuar';
    const { targeting, resourceCost, name } = use.ability;
    if (this.target()) return name + ' sobre ' + this.target();
    switch (targeting) {
      case 'ALL_ALLIES':
        return name + ' sobre todos los aliados';
      case 'ALL_ENEMIES':
        return name + ' sobre todos los enemigos';
      case 'SELF':
        return name + ' sobre ' + this.actor().name;
      default:
        return (
          'Selecciona un ' +
          (targeting === 'SINGLE_ALLY' ? 'aliado' : 'enemigo') +
          (resourceCost ? '' : ' para actuar ahora')
        );
    }
  });
  protected cost({ resourceCost }: AbilityPresentation): string {
    return (
      '1 acción' +
      (resourceCost
        ? ' + ' + resourceCost.amount + ' ' + resourceName(resourceCost.resourceId).toLowerCase()
        : '')
    );
  }
}
