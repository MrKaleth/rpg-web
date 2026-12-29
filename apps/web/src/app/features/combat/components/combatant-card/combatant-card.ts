import { Component, computed, input, output } from '@angular/core';
import type { CombatantResponse, PlaybackCue } from '../../models/combat.model';
import { effectName } from '../../playback/combat-event-presenter';
import { identity, resourcesOf } from '../combatant-presentation';

@Component({
  selector: 'app-combatant-card',
  templateUrl: './combatant-card.html',
  styleUrl: './combatant-card.scss',
})
export class CombatantCard {
  readonly actor = input.required<CombatantResponse>();
  readonly active = input(false);
  readonly selectable = input(false);
  readonly selected = input(false);
  readonly area = input(false);
  readonly targeting = input(false);
  readonly cue = input<PlaybackCue | null>(null);
  readonly choose = output<string>();
  protected readonly identity = computed(() => identity(this.actor()));
  protected readonly resources = computed(() => resourcesOf(this.actor()));
  protected readonly effectName = effectName;
  protected readonly percent = computed(() => {
    const { currentHp, maxHp } = this.actor();
    return maxHp > 0 ? Math.max(0, Math.min(100, (100 * currentHp) / maxHp)) : 0;
  });
  protected readonly impact = computed(() => {
    const cue = this.cue();
    return cue?.targetIds.includes(this.actor().id) ? cue : null;
  });
}
