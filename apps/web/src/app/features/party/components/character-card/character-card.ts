import { Component, computed, input } from '@angular/core';
import type { Character } from '../../models/party.model';
import { CharacterAttributes } from '../character-attributes/character-attributes';
import { classPresentation } from '../../../../shared/class-presentation';

@Component({
  selector: 'app-character-card',
  imports: [CharacterAttributes],
  templateUrl: './character-card.html',
  styleUrl: './character-card.scss',
})
export class CharacterCard {
  readonly character = input.required<Character>();
  protected readonly role = computed(() => classPresentation(this.character().classId));
}
