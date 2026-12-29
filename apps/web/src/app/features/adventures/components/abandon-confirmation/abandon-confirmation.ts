import {
  afterNextRender,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  output,
  viewChild,
} from '@angular/core';

@Component({
  selector: 'app-abandon-confirmation',
  host: { '(keydown.escape)': 'escape($event)' },
  templateUrl: './abandon-confirmation.html',
  styleUrl: './abandon-confirmation.scss',
})
export class AbandonConfirmation {
  readonly cancelled = output<void>();
  readonly confirmed = output<void>();
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private resolved = false;

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      const dialog = this.dialog().nativeElement;
      const trigger = dialog.ownerDocument.activeElement;
      if (dialog.showModal) dialog.showModal();
      else dialog.open = true;
      dialog.querySelector('button')?.focus();
      destroy.onDestroy(() => {
        dialog.close?.();
        if (trigger instanceof HTMLElement && trigger.isConnected)
          trigger.focus({ preventScroll: true });
      });
    });
  }

  protected answer(abandon: boolean): void {
    if (this.resolved) return;
    this.resolved = true;
    if (abandon) this.confirmed.emit();
    else this.cancelled.emit();
  }

  protected escape(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    this.answer(false);
  }
}
