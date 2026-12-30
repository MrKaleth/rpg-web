import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { CampaignDetailStore } from '../../state/campaign-detail.store';

@Component({
  selector: 'app-campaign-recovery',
  templateUrl: './campaign-recovery.html',
  styleUrl: './campaign-recovery.scss',
  host: { '(keydown)': 'onKey($event)' },
})
export class CampaignRecovery {
  readonly retainReplay = input.required<boolean>();
  readonly replaying = output<HTMLButtonElement>();
  protected readonly store = inject(CampaignDetailStore);
  protected readonly confirming = signal(false);
  protected readonly busy = computed(() =>
    ['loading', 'submitting', 'syncing'].includes(this.store.phase()),
  );
  private readonly injector = inject(Injector);
  private readonly discard = viewChild<ElementRef<HTMLButtonElement>>('discard');
  private readonly keep = viewChild<ElementRef<HTMLButtonElement>>('keep');

  protected replay(event: MouseEvent, button: HTMLButtonElement): void {
    if (event.detail > 1 || !this.store.canReplay()) return;
    this.replaying.emit(button);
    this.store.retryPending();
  }

  protected confirm(open: boolean): void {
    if (this.busy()) return;
    this.confirming.set(open);
    const target = open ? this.keep : this.discard;
    afterNextRender(() => target()?.nativeElement.focus(), { injector: this.injector });
  }

  protected remove(event: MouseEvent): void {
    if (event.detail > 1 || this.busy() || !this.confirming()) return;
    this.confirming.set(false);
    this.store.discardPending();
  }

  protected onKey(event: KeyboardEvent): void {
    if (event.key === 'Escape' && this.confirming()) {
      event.preventDefault();
      this.confirm(false);
    }
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
  }
}
