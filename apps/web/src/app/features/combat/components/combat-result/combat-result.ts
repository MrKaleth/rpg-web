import { Component, computed, input, output } from '@angular/core';
import type { CombatantResponse, CombatOutcome } from '../../models/combat.model';

@Component({
  selector: 'app-combat-result',
  templateUrl: './combat-result.html',
  styleUrl: './combat-result.scss',
})
export class CombatResult {
  readonly outcome = input.required<CombatOutcome>();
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
