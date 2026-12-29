import {
  afterRenderEffect,
  Component,
  computed,
  ElementRef,
  inject,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { distinctUntilChanged, map } from 'rxjs';
import { AbandonConfirmation } from '../../components/abandon-confirmation/abandon-confirmation';
import { AdventureCatalog } from '../../components/adventure-catalog/adventure-catalog';
import { AdventureResult } from '../../components/adventure-result/adventure-result';
import { AdventureStage } from '../../components/adventure-stage/adventure-stage';
import { AdventureStore } from '../../state/adventure.store';

@Component({
  selector: 'app-adventures-page',
  imports: [RouterLink, AdventureCatalog, AdventureStage, AdventureResult, AbandonConfirmation],
  providers: [AdventureStore],
  templateUrl: './adventures-page.html',
  styleUrl: './adventures-page.scss',
  host: { '(keydown)': 'preventRepeat($event)' },
})
export class AdventuresPage {
  protected readonly store = inject(AdventureStore);
  protected readonly route = inject(ActivatedRoute);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');
  protected readonly activity = computed(() => {
    switch (this.store.phase()) {
      case 'loading':
        return 'Consultando aventuras…';
      case 'syncing':
        return 'Actualizando la aventura…';
      case 'starting':
        return 'Iniciando aventura…';
      case 'continuing':
        return 'Iniciando el próximo encuentro…';
      case 'abandoning':
        return 'Abandonando la aventura…';
      default:
        return '';
    }
  });

  constructor() {
    this.route.queryParamMap
      .pipe(
        map((params) => params.get('run')),
        distinctUntilChanged(),
        takeUntilDestroyed(),
      )
      .subscribe((id) => this.store.enter(id));

    // No mover el foco al reflejar el ID en la URL o al cerrar la confirmación.
    let previous: string | undefined;
    afterRenderEffect(() => {
      const phase = this.store.phase();
      const run = this.store.run();
      const screen = phase === 'run' && run ? run.id + '-' + run.runPhase : phase;
      const changed = previous !== screen;
      previous = screen;
      if (!changed || this.activity() || this.store.abandonPending()) return;
      const heading = this.heading().nativeElement;
      if (!heading.ownerDocument.activeElement?.closest('nav')) heading.focus();
    });
  }

  protected preventRepeat(event: KeyboardEvent): void {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
  }
}
