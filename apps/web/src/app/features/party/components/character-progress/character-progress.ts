import { Component, computed, input } from '@angular/core';
import type { Character } from '../../models/party.model';

@Component({
  selector: 'app-character-progress',
  templateUrl: './character-progress.html',
  styleUrl: './character-progress.scss',
})
export class CharacterProgress {
  readonly character = input.required<Character>();

  protected readonly percentage = computed(() => {
    const { experience, progression } = this.character();
    const { currentLevelExperience: start, nextLevelExperience: end } = progression;
    if (end === null || end <= start || experience < start || experience >= end) return null;
    return ((experience - start) / (end - start)) * 100;
  });
}
