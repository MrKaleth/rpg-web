import { Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { classPresentation } from '../../../../shared/class-presentation';
import { creationDate, reference, statusLabel } from '../../campaign-presentation';
import { CampaignBell } from '../../components/campaign-bell/campaign-bell';
import { CampaignsStore } from '../../state/campaigns.store';

@Component({
  selector: 'app-campaigns-page',
  imports: [RouterLink, CampaignBell],
  providers: [CampaignsStore],
  host: { '(window:pageshow)': 'onPageShow($event)' },
  templateUrl: './campaigns-page.html',
  styleUrl: './campaigns-page.scss',
})
export class CampaignsPage {
  protected readonly store = inject(CampaignsStore);
  protected readonly classes = classPresentation;
  protected readonly date = creationDate;
  protected readonly reference = reference;
  protected readonly statuses = statusLabel;
  protected readonly discarded: boolean;

  constructor() {
    const info = inject(Router).currentNavigation()?.extras.info;
    this.discarded =
      !!info &&
      typeof info === 'object' &&
      'discardedCreation' in info &&
      info.discardedCreation === true;
  }

  protected onPageShow(event: PageTransitionEvent): void {
    if (event.persisted) this.store.refresh();
  }
}
