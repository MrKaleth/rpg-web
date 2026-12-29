import { Component, input } from '@angular/core';

@Component({
  selector: 'app-reward-icon',
  template: `
    <svg viewBox="0 0 24 24" aria-hidden="true">
      @if (kind() === 'gold') {
        <ellipse cx="9" cy="12" rx="7" ry="3" />
        <path
          d="M2 12v6a7 3 0 0 0 14 0v-6M2 15a7 3 0 0 0 14 0M8 6v3m14-3v8q0 2-4 3M17 12q5-1 5-3"
        />
        <ellipse cx="15" cy="6" rx="7" ry="3" />
      } @else {
        <path
          d="M10 3c1 6 2 8 8 9-6 1-7 3-8 9-1-6-2-8-8-9 6-1 7-3 8-9ZM19 2v6m-3-3h6M19 17v4m-2-2h4"
        />
      }
    </svg>
  `,
  styles: `
    :host {
      display: inline-flex;
    }
    svg {
      width: 1.15rem;
      height: 1.15rem;
      stroke: currentColor;
    }
  `,
})
export class RewardIcon {
  readonly kind = input.required<'gold' | 'xp'>();
}
