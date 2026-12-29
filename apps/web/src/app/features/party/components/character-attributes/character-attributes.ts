import { Component, input } from '@angular/core';
import type { CharacterAttributes as Attributes } from '../../models/party.model';

@Component({
  selector: 'app-character-attributes',
  templateUrl: './character-attributes.html',
  styleUrl: './character-attributes.scss',
})
export class CharacterAttributes {
  readonly attributes = input.required<Attributes>();
  protected readonly labels = [
    { key: 'strength', short: 'FUE', name: 'Fuerza' },
    { key: 'dexterity', short: 'DES', name: 'Destreza' },
    { key: 'constitution', short: 'CON', name: 'Constitución' },
    { key: 'intelligence', short: 'INT', name: 'Inteligencia' },
    { key: 'wisdom', short: 'SAB', name: 'Sabiduría' },
    { key: 'charisma', short: 'CAR', name: 'Carisma' },
  ] satisfies { key: keyof Attributes; short: string; name: string }[];
}
