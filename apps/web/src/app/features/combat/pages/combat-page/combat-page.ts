import {
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { distinctUntilChanged, map } from 'rxjs';
import { AbandonConfirmation } from '../../../adventures/components/abandon-confirmation/abandon-confirmation';
import { readEncounterInfo } from '../../../adventures/encounter-navigation';
import { CombatActionPanel } from '../../components/combat-action-panel/combat-action-panel';
import { CombatHeader } from '../../components/combat-header/combat-header';
import { CombatLog } from '../../components/combat-log/combat-log';
import { CombatResult, resultTitle } from '../../components/combat-result/combat-result';
import { CombatantCard } from '../../components/combatant-card/combatant-card';
import { InitiativeBar } from '../../components/initiative-bar/initiative-bar';
import { CombatPlaybackService } from '../../playback/combat-playback.service';
import { CombatStore } from '../../state/combat.store';

@Component({
  selector: 'app-combat-page',
  imports: [
    RouterLink,
    AbandonConfirmation,
    CombatHeader,
    InitiativeBar,
    CombatantCard,
    CombatActionPanel,
    CombatLog,
    CombatResult,
  ],
  providers: [CombatStore, CombatPlaybackService],
  templateUrl: './combat-page.html',
  styleUrl: './combat-page.scss',
  host: { '(document:keydown.escape)': 'cancel()', '(keydown)': 'preventRepeat($event)' },
})
export class CombatPage {
  protected readonly route = inject(ActivatedRoute);
  protected readonly store = inject(CombatStore);
  protected readonly playback = inject(CombatPlaybackService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private returnFocus: HTMLElement | null = null;
  private readonly roster = computed(() =>
    Object.values(this.playback.displayState()?.combatants ?? {}),
  );
  protected readonly allies = computed(() =>
    this.roster().filter((actor) => actor.side === 'PLAYER'),
  );
  protected readonly enemies = computed(() =>
    this.roster().filter((actor) => actor.side === 'ENEMY'),
  );
  protected readonly actor = computed(() => {
    const state = this.playback.displayState();
    return state?.activeCombatantId ? state.combatants[state.activeCombatantId] : undefined;
  });
  protected readonly target = computed(() => {
    const id = this.store.selectedTargetId();
    return id ? this.playback.displayState()?.combatants[id].name : undefined;
  });
  protected readonly area = computed(() => {
    const targeting = this.store.selectedAbility()?.ability.targeting;
    return targeting === 'ALL_ALLIES' || targeting === 'ALL_ENEMIES';
  });
  protected readonly status = computed(() => {
    switch (this.store.phase()) {
      case 'loading':
        return 'Consultando el combate…';
      case 'syncing':
        return 'Actualizando el combate…';
      case 'submitting':
        return this.store.isStarting() ? 'Iniciando combate…' : 'Resolviendo acción…';
      case 'abandoning':
        return 'Abandonando la aventura…';
      case 'replaying':
        return this.playback.cue()?.actorId ? this.playback.message() : '';
      case 'ready':
        return 'Turno de ' + this.actor()?.name;
      case 'finished': {
        const combat = this.store.confirmedCombat();
        return combat ? resultTitle(combat) : '';
      }
      default:
        return '';
    }
  });

  constructor() {
    let previous = this.store.phase();
    // Tras NavigationEnd el Router ya no expone info. Solo pertenece al primer destino.
    let info: unknown = inject(Router).currentNavigation()?.extras.info;
    this.route.queryParamMap
      .pipe(
        map((params) => params.get('id')),
        distinctUntilChanged(),
        takeUntilDestroyed(),
      )
      .subscribe((id) => {
        const initial = readEncounterInfo(info, id);
        info = undefined;
        this.store.enter(id, initial);
      });

    // En modo instantáneo puede aparecer otro control bajo el puntero antes del segundo clic.
    const clicks = new AbortController();
    this.host.addEventListener(
      'click',
      (event) => {
        if (
          event.detail > 1 &&
          event.target instanceof Element &&
          event.target.closest('.battle button, .training button')
        ) {
          event.stopPropagation();
        }
      },
      { capture: true, signal: clicks.signal },
    );
    inject(DestroyRef).onDestroy(() => clicks.abort());

    // Solo se cambia el foco al pasar de una decisión a otra, después de renderizar sus controles.
    afterRenderEffect(() => {
      const phase = this.store.phase();
      const current = this.host.ownerDocument.activeElement;
      const changed = previous !== phase;
      previous = phase;
      if (current?.closest('app-combat-header,app-combat-log')) return;
      if (changed) {
        this.returnFocus = null;
        if (phase === 'ready') this.focus('app-combat-action-panel button');
        if (phase === 'finished') this.focus('app-combat-result :is(button,a)');
        if (phase === 'between') this.focus('.training a');
        if (phase === 'replaying') this.focus('.skip');
        if (phase === 'error') this.focus('.failure :is(button,a)');
      }
      if (phase === 'ready') {
        if (this.store.canConfirm()) this.focus('.confirm');
        else if (this.store.selectedAbility()) this.focus('app-combatant-card button:enabled');
      }
    });
  }

  protected choose(id?: string): void {
    const current = this.host.ownerDocument.activeElement;
    this.returnFocus =
      current instanceof HTMLElement && current.closest('app-combat-action-panel') ? current : null;
    if (id) this.store.selectAbility(id);
    else this.store.endTurn();
  }

  protected cancel(): void {
    if (!this.store.selectedAbility() && !this.store.endTurnPending()) return;
    this.store.cancel();
    if (this.returnFocus?.isConnected) this.returnFocus.focus();
    else this.focus('app-combat-action-panel button[aria-pressed=true], .end-turn.pending');
  }

  protected preventRepeat(event: KeyboardEvent): void {
    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault();
  }

  private focus(selector: string): void {
    this.host.querySelector<HTMLElement>(selector)?.focus();
  }
}
