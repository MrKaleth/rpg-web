import { Routes } from '@angular/router';
import { Status } from './status';

export const routes: Routes = [
  { path: '', component: Status, title: 'RPG Web' },
  {
    path: 'campaigns',
    title: 'Campañas · RPG Web',
    loadComponent: () =>
      import('./features/campaigns/pages/campaigns-page/campaigns-page').then(
        (page) => page.CampaignsPage,
      ),
  },
  {
    path: 'campaigns/new',
    title: 'Nueva partida · RPG Web',
    loadComponent: () =>
      import('./features/campaigns/pages/campaign-creation-page/campaign-creation-page').then(
        (page) => page.CampaignCreationPage,
      ),
  },
  {
    path: 'campaigns/:campaignRunId',
    title: 'Partida guardada · RPG Web',
    loadComponent: () =>
      import('./features/campaigns/pages/campaign-detail-page/campaign-detail-page').then(
        (page) => page.CampaignDetailPage,
      ),
  },
  {
    path: 'party',
    title: 'Mi grupo · RPG Web',
    loadComponent: () =>
      import('./features/party/pages/party-page/party-page').then((page) => page.PartyPage),
  },
  {
    path: 'adventures',
    title: 'Aventuras · RPG Web',
    loadComponent: () =>
      import('./features/adventures/pages/adventures-page/adventures-page').then(
        (page) => page.AdventuresPage,
      ),
  },
  {
    path: 'combat',
    title: 'Combate · RPG Web',
    loadComponent: () =>
      import('./features/combat/pages/combat-page/combat-page').then((page) => page.CombatPage),
  },
];
