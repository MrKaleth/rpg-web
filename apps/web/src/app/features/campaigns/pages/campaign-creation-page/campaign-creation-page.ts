import { Component, computed, effect, ElementRef, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { classPresentation } from '../../../../shared/class-presentation';
import { resourceName } from '../../../combat/resource-presentation';
import { CharacterAttributes } from '../../../party/components/character-attributes/character-attributes';
import { normalizeProtagonistName } from '../../models/protagonist-name';
import { CampaignCreationStore } from '../../state/campaign-creation.store';

@Component({
  selector: 'app-campaign-creation-page',
  imports: [RouterLink, CharacterAttributes],
  providers: [CampaignCreationStore],
  templateUrl: './campaign-creation-page.html',
  styleUrl: './campaign-creation-page.scss',
})
export class CampaignCreationPage {
  protected readonly store = inject(CampaignCreationStore);
  protected readonly touched = signal(false);
  protected readonly invalid = computed(
    () => this.touched() && !normalizeProtagonistName(this.store.name()),
  );
  protected readonly locked = computed(() => ['sending', 'confirmed'].includes(this.store.phase()));
  protected readonly selected = computed(() =>
    this.store.campaign()?.classes.find((c) => c.classId === this.store.classId()),
  );
  protected readonly capacities = computed(() =>
    Object.entries(this.selected()?.resourceLimits ?? {}).map(
      ([id, max]) => max + ' ' + resourceName(id, max).toLowerCase(),
    ),
  );
  protected readonly role = classPresentation;
  private readonly nameInput = viewChild<ElementRef<HTMLInputElement>>('nameInput');
  private readonly retry = viewChild<ElementRef<HTMLButtonElement>>('retry');

  constructor() {
    effect(() => this.retry()?.nativeElement.focus());
  }

  protected submit(event: Event) {
    event.preventDefault();
    if (this.locked() || this.store.phase() === 'uncertain') return;
    this.touched.set(true);
    if (this.invalid()) {
      this.nameInput()?.nativeElement.focus();
      return;
    }
    this.store.submit();
  }

  protected discard() {
    this.store.discardPending();
    this.nameInput()?.nativeElement.focus();
  }
}
