import { Component, computed, inject, output } from '@angular/core';
import type { NarrativeChoice } from '../../models/campaign.model';
import { CampaignDetailStore } from '../../state/campaign-detail.store';

interface Action {
  generation: number;
  version: number;
  choice: NarrativeChoice;
}

@Component({
  selector: 'app-campaign-choices',
  template: `
    <section class="choices" aria-labelledby="choices-title">
      <h2 id="choices-title">¿Qué haces?</h2>
      @for (action of actions(); track action.choice.choiceId) {
        @let choice = action.choice;
        <button
          type="button"
          #button
          [attr.aria-disabled]="!choice.enabled || !store.canChoose()"
          (pointerdown)="press(action)"
          (mousedown)="mouseDown($event, action)"
          (keydown)="keyDown($event, action)"
          (click)="activate($event, action, button)"
          [class.locked]="!choice.enabled"
          [attr.aria-labelledby]="'choice-' + choice.choiceId"
          [attr.aria-describedby]="choice.enabled ? null : 'reason-' + choice.choiceId"
        >
          <span [id]="'choice-' + choice.choiceId">{{ choice.label }}</span>
          @if (choice.blockedReason) {
            <small [id]="'reason-' + choice.choiceId">{{ choice.blockedReason }}</small>
          }
          <svg aria-hidden="true" viewBox="0 0 24 24">
            @if (choice.enabled) {
              <use href="combat/icons.svg#arrow" transform="rotate(180 12 12)" />
            } @else {
              <rect x="4" y="10" width="16" height="12" rx="2" />
              <path d="M7 10V7a5 5 0 0 1 10 0v3M12 15v2" />
            }
          </svg>
        </button>
      }
    </section>
  `,
  styleUrl: './campaign-choices.scss',
})
export class CampaignChoices {
  readonly choosing = output<HTMLButtonElement>();
  protected readonly store = inject(CampaignDetailStore);
  protected readonly actions = computed(() => {
    const generation = this.store.generation();
    const version = this.store.run()?.version;
    if (version === undefined) return [];
    return this.store.choices().map((choice) => ({ generation, version, choice }));
  });

  // Ausente si la tecnología de asistencia genera directamente el click. Null indica un gesto rechazado.
  private pressed?: Action | null;

  protected press(action: Action): void {
    this.pressed = this.store.canChoose() && action.choice.enabled ? action : null;
  }

  protected mouseDown(event: MouseEvent, action: Action): void {
    // Chrome puede reiniciar el contador de click si el objetivo cambió entre pulsaciones.
    if (event.detail > 1) this.pressed = null;
    else if (this.pressed === undefined) this.press(action);
  }

  protected keyDown(event: KeyboardEvent, action: Action): void {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (event.repeat) {
      event.preventDefault();
      this.pressed = null;
      return;
    }
    this.press(action);
  }

  protected activate(event: MouseEvent, action: Action, button: HTMLButtonElement): void {
    const pressed = this.pressed;
    this.pressed = undefined;
    if (
      event.detail > 1 ||
      (event.detail > 0 && !pressed) ||
      (pressed !== undefined && pressed !== action) ||
      !action.choice.enabled ||
      !this.store.canChoose() ||
      action.generation !== this.store.generation() ||
      action.version !== this.store.run()?.version
    )
      return;
    this.choosing.emit(button);
    this.store.choose(action.generation, action.version, action.choice.choiceId);
  }
}
