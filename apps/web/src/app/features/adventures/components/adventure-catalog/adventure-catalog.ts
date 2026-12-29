import { Component, input, output } from '@angular/core';
import type { AdventureDto } from '../../models/adventure.model';

@Component({
  selector: 'app-adventure-catalog',
  templateUrl: './adventure-catalog.html',
  styleUrl: './adventure-catalog.scss',
})
export class AdventureCatalog {
  readonly adventures = input.required<readonly AdventureDto[]>();
  readonly canStart = input.required<boolean>();
  readonly startingId = input<string | null>(null);
  readonly start = output<string>();
}
