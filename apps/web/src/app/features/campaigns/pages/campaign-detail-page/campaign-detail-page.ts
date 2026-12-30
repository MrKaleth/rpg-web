import { afterRenderEffect, Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { distinctUntilChanged, map } from 'rxjs';
import { creationDate, reference, statusLabel } from '../../campaign-presentation';
import { CampaignBell } from '../../components/campaign-bell/campaign-bell';
import type { CampaignDetail } from '../../models/campaign.model';
import { CampaignDetailStore } from '../../state/campaign-detail.store';
import { CampaignChoices } from './campaign-choices';
import { CampaignHero } from './campaign-hero';
import { CampaignRecovery } from './campaign-recovery';

interface Activation {
  button: HTMLButtonElement;
  generation: number;
  origin?: string;
  replay: boolean;
}

@Component({
  selector: 'app-campaign-detail-page',
  imports: [RouterLink, CampaignBell, CampaignChoices, CampaignHero, CampaignRecovery],
  providers: [CampaignDetailStore],
  host: { '(window:pageshow)': 'onPageShow($event)', '(document:focusin)': 'onFocus($event)' },
  templateUrl: './campaign-detail-page.html',
  styleUrl: './campaign-detail-page.scss',
})
export class CampaignDetailPage {
  protected readonly store = inject(CampaignDetailStore);
  protected readonly statuses = statusLabel;
  protected readonly date = creationDate;
  protected readonly reference = reference;

  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly failure = viewChild<ElementRef<HTMLElement>>('failure');
  private readonly notice = viewChild<ElementRef<HTMLElement>>('conflictNotice');
  private readonly status = viewChild.required<ElementRef<HTMLElement>>('status');
  protected readonly activation = signal<Activation | null>(null);
  private moved = false;
  private lastFocus: HTMLElement | null = null;

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(
        map((params) => params.get('campaignRunId')?.toLowerCase() ?? ''),
        distinctUntilChanged(),
        takeUntilDestroyed(),
      )
      .subscribe((id) => this.store.open(id));

    afterRenderEffect(() => {
      const action = this.activation();
      const phase = this.store.phase();
      if (action) {
        if (phase === 'submitting' || phase === 'syncing') return;
        this.activation.set(null);
        const scene = this.store.scene();
        if (
          !this.moved &&
          action.generation === this.store.generation() &&
          scene &&
          scene.currentNodeId !== action.origin
        ) {
          this.heading()?.nativeElement.focus();
          return;
        }
      }
      // Al descartar, reintentar o perder acceso puede desaparecer el control que tenía foco.
      if (this.lastFocus && !this.lastFocus.isConnected) {
        (this.failure() ?? this.notice() ?? this.status()).nativeElement.focus();
      }
    });
  }

  protected remember(button: HTMLButtonElement, replay: boolean): void {
    this.moved = false;
    this.activation.set({
      button,
      replay,
      generation: this.store.generation(),
      origin: this.store.scene()?.currentNodeId,
    });
  }

  protected onFocus(event: FocusEvent): void {
    this.lastFocus = event.target instanceof HTMLElement ? event.target : null;
    const action = this.activation();
    if (action && action.button !== event.target) this.moved = true;
  }

  protected checkpointMessage(run: CampaignDetail): string {
    return run.campaignId === 'last-bell' && run.contentVersion === '1.1.0'
      ? 'Fin del tramo disponible. Tu partida seguirá guardada en el refugio'
      : 'Fin del tramo disponible. Tu partida seguirá guardada';
  }

  protected onPageShow(event: PageTransitionEvent): void {
    if (event.persisted) this.store.restore();
  }
}
