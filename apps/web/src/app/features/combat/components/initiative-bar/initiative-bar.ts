import { Component, input } from '@angular/core';
import type { CombatDisplayState } from '../../models/combat.model';
import { identity } from '../combatant-presentation';

@Component({
  selector: 'app-initiative-bar',
  templateUrl: './initiative-bar.html',
  styleUrl: './initiative-bar.scss',
})
export class InitiativeBar {
  readonly state = input.required<CombatDisplayState>();
  readonly rolling = input(false);
  protected readonly identity = identity;
}
