import { Component, computed, input } from '@angular/core';
import type { Character } from '../../models/party.model';
import { CharacterAttributes } from '../character-attributes/character-attributes';
import { CharacterProgress } from '../character-progress/character-progress';
import { resourceName } from '../../../combat/resource-presentation';
import { classPresentation } from '../../../../shared/class-presentation';

@Component({
  selector: 'app-character-card',
  imports: [CharacterAttributes, CharacterProgress],
  templateUrl: './character-card.html',
  styleUrl: './character-card.scss',
})
export class CharacterCard {
  readonly character = input.required<Character>();
  protected readonly role = computed(() => classPresentation(this.character().classId));
  protected readonly capacities = computed(() =>
    Object.entries(this.character().resourceLimits).map(([id, max]) => ({
      id,
      label: `Máximo de ${max} ${resourceName(id, max).toLowerCase()}`,
    })),
  );
}
