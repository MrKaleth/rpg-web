import { Component, computed, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CombatantResponse, CombatResponse } from '../../models/combat.model';

export function resultTitle(combat: CombatResponse): string {
  if (combat.status === 'ABANDONED') return 'Aventura abandonada';
  if (combat.status === 'DEFEAT') return 'Derrota';
  if (!combat.isLastCombat || combat.runPhase !== 'COMPLETED') return 'Encuentro superado';
  return 'Victoria';
}

@Component({
  selector: 'app-combat-result',
  imports: [RouterLink],
  templateUrl: './combat-result.html',
  styleUrl: './combat-result.scss',
})
export class CombatResult {
  readonly combat = input.required<CombatResponse>();
  protected readonly title = computed(() => resultTitle(this.combat()));
  protected readonly destination = computed(() => {
    const combat = this.combat();
    if (!combat.isLastCombat) return 'Ver aventura';
    if (combat.runPhase === 'BETWEEN_ENCOUNTERS') return 'Continuar aventura';
    return 'Ver resultado de aventura';
  });
  readonly allies = input.required<CombatantResponse[]>();
  readonly starting = input(false);
  readonly start = output<void>();
  protected readonly survivors = computed(() =>
    this.allies()
      .filter((actor) => actor.currentHp > 0)
      .map((actor) => actor.name)
      .join(', '),
  );
}
