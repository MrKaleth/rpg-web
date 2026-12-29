import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { CombatResponse, PlaybackSpeed } from '../../models/combat.model';

@Component({
  selector: 'app-combat-header',
  imports: [RouterLink],
  templateUrl: './combat-header.html',
  styleUrl: './combat-header.scss',
})
export class CombatHeader {
  readonly combat = input.required<CombatResponse | null>();
  readonly canAbandon = input.required<boolean>();
  readonly abandon = output<void>();
  readonly round = input<number>();
  readonly speed = input.required<PlaybackSpeed>();
  readonly speedChange = output<PlaybackSpeed>();
  protected readonly modes: PlaybackSpeed[] = [1, 2, 'instant'];
}
