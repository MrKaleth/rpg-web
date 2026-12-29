import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AbandonConfirmation } from './abandon-confirmation';

@Component({
  imports: [AbandonConfirmation],
  template: ` <button (click)="show.set(true)">Abandonar</button>
    @if (show()) {
      <app-abandon-confirmation (confirmed)="confirm()" (cancelled)="show.set(false)" />
    }`,
})
class Host {
  readonly show = signal(false);
  readonly confirm = vi.fn(() => this.show.set(false));
}

describe('AbandonConfirmation', () => {
  function open() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const trigger = element.querySelector('button')!;
    trigger.focus();
    trigger.click();
    fixture.detectChanges();
    const dialog = element.querySelector('dialog')!;
    const [keep, leave] = dialog.querySelectorAll('button');
    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute('aria-describedby')).toBe('abandon-text');
    expect(document.activeElement).toBe(keep);
    return { fixture, trigger, keep, leave, dialog };
  }

  it.each(['Escape', 'cancel', 'keep'])('cancels on %s and restores focus', (mode) => {
    const { fixture, trigger, keep, dialog } = open();
    if (mode === 'keep') keep.click();
    else if (mode === 'Escape')
      keep.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    else dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    fixture.detectChanges();
    expect(fixture.componentInstance.confirm).not.toHaveBeenCalled();
    expect(dialog.isConnected).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('accepts one choice even before change detection removes the buttons', () => {
    const { fixture, leave, dialog } = open();
    leave.click();
    leave.click();
    fixture.detectChanges();
    expect(fixture.componentInstance.confirm).toHaveBeenCalledTimes(1);
    expect(dialog.isConnected).toBe(false);
  });
});
