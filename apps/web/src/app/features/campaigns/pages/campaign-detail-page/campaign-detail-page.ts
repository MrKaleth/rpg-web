import { afterRenderEffect, Component, ElementRef, inject, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { distinctUntilChanged, map } from 'rxjs';
import { CharacterCard } from '../../../party/components/character-card/character-card';
import { creationDate, reference, statusLabel } from '../../campaign-presentation';
import { CampaignBell } from '../../components/campaign-bell/campaign-bell';
import { CampaignDetailStore } from '../../state/campaign-detail.store';

@Component({
  selector: 'app-campaign-detail-page',
  imports: [RouterLink, CharacterCard, CampaignBell],
  providers: [CampaignDetailStore],
  host: { '(window:pageshow)': 'onPageShow($event)' },
  templateUrl: './campaign-detail-page.html',
  styleUrl: './campaign-detail-page.scss',
})
export class CampaignDetailPage {
  protected readonly store = inject(CampaignDetailStore);
  protected readonly statuses = statusLabel;
  protected readonly date = creationDate;
  protected readonly reference = reference;
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');

  constructor() {
    inject(ActivatedRoute)
      .paramMap.pipe(
        map((params) => params.get('campaignRunId')?.toLowerCase() ?? ''),
        distinctUntilChanged(),
        takeUntilDestroyed(),
      )
      .subscribe((id) => this.store.open(id));

    afterRenderEffect(() => {
      const heading = this.heading()?.nativeElement;
      if (heading && heading.ownerDocument.activeElement === heading.ownerDocument.body) {
        heading.focus({ preventScroll: true });
      }
    });
  }

  protected onPageShow(event: PageTransitionEvent): void {
    if (event.persisted) this.store.refresh();
  }
}
