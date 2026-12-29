import { Component, computed, input, output } from '@angular/core';
import type { CombatantResponse, PlaybackCue } from '../../models/combat.model';
import { effectName } from '../../playback/combat-event-presenter';
import { resourcesOf } from '../../resource-presentation';
import { identity } from '../combatant-presentation';
import { ResourceCounter } from '../resource-counter/resource-counter';

@Component({
  selector: 'app-combatant-card',
  imports: [ResourceCounter],
  templateUrl: './combatant-card.html',
  styleUrl: './combatant-card.scss',
})
export class CombatantCard {
  readonly actor = input.required<CombatantResponse>();
  readonly active = input(false);
  readonly selectable = input(false);
  readonly confirmTarget = input(false);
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
