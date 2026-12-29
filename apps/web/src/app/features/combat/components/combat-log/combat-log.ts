import { NgTemplateOutlet } from '@angular/common';
import { afterRenderEffect, Component, ElementRef, input, signal, viewChild } from '@angular/core';
import type { CombatLogEntry } from '../../models/combat.model';

@Component({
  selector: 'app-combat-log',
  imports: [NgTemplateOutlet],
  templateUrl: './combat-log.html',
  styleUrl: './combat-log.scss',
})
export class CombatLog {
  readonly entries = input.required<readonly CombatLogEntry[]>();
  protected readonly expanded = signal(false);
  private readonly history = viewChild.required<ElementRef<HTMLElement>>('history');
  private firstId?: number;
  private following = true;

  constructor() {
    afterRenderEffect(() => {
      const first = this.entries()[0]?.id;
      // Al abrir en móvil el contenedor vuelve a tener altura medible.
      this.expanded();
      if (first !== this.firstId) {
        this.firstId = first;
        this.following = true;
      }
      if (this.following) {
        const history = this.history().nativeElement;
        history.scrollTop = history.scrollHeight;
      }
    });
  }

  // Recordar la posición antes de que un nuevo evento cambie la altura del registro.
  protected rememberPosition(): void {
    const { scrollHeight, scrollTop, clientHeight } = this.history().nativeElement;
    this.following = scrollHeight - scrollTop - clientHeight <= 2;
  }
}
