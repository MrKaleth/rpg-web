import { Component, input } from '@angular/core';
import type { resourcesOf } from '../../resource-presentation';

@Component({
  selector: 'app-resource-counter',
  host: { '[class.compact]': 'compact()' },
  templateUrl: './resource-counter.html',
  styleUrl: './resource-counter.scss',
})
export class ResourceCounter {
  readonly resource = input.required<ReturnType<typeof resourcesOf>[number]>();
  readonly compact = input(false);
}
