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
