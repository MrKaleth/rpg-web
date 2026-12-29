import { Routes } from '@angular/router';
import { Status } from './status';

export const routes: Routes = [
  { path: '', component: Status, title: 'RPG Web' },
  {
    path: 'party',
    title: 'Mi grupo · RPG Web',
    loadComponent: () =>
      import('./features/party/pages/party-page/party-page').then((page) => page.PartyPage),
  },
];
