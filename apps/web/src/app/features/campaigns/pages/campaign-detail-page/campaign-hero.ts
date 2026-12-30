import { Component, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { fromEvent } from 'rxjs';
import { classPresentation } from '../../../../shared/class-presentation';
import { CharacterCard } from '../../../party/components/character-card/character-card';
import type { Character } from '../../../party/models/party.model';

@Component({
  selector: 'app-campaign-hero',
  imports: [CharacterCard],
  template: `
    @let character = hero();
    <details class="hero" [open]="expanded()" (toggle)="remember(sheet.open)" #sheet>
      <summary>
        <h2>
          Ficha del protagonista<span
            >{{ character.name }} · {{ role(character.classId).label }}</span
          >
        </h2>
      </summary>
      <app-character-card [character]="character" />
    </details>
  `,
  styleUrl: './campaign-hero.scss',
})
export class CampaignHero {
  readonly hero = input.required<Character>();
  protected readonly role = classPresentation;
  private readonly compact = window.matchMedia?.('(max-width: 55rem)');
  protected readonly expanded = signal(!this.compact?.matches);
  private manual = false;

  constructor() {
    if (this.compact) {
      fromEvent<MediaQueryListEvent>(this.compact, 'change')
        .pipe(takeUntilDestroyed())
        .subscribe(({ matches }) => {
          if (!this.manual) this.expanded.set(!matches);
        });
    }
  }

  protected remember(open: boolean): void {
    // Solo una apertura o cierre distinto del valor aplicado por Angular es manual.
    if (open !== this.expanded()) {
      this.manual = true;
      this.expanded.set(open);
    }
  }
}
