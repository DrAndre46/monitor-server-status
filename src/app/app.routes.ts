import { Routes } from '@angular/router';
import { authGuard } from './core/auth-guard';

// Le pagine si caricano al primo uso (`loadComponent`): chi apre il login non scarica la Home.
// Solo il login è pubblico; tutto il resto passa dal guard (R-02, 02-design.md §9.1).
export const routes: Routes = [
  {
    path: 'login',
    title: 'Accesso · FS25 Monitor',
    loadComponent: () => import('./login/login').then((m) => m.Login),
  },
  {
    // La shell (sidebar e topbar) avvolge tutte le pagine protette, quindi il guard sta qui una volta
    // sola. /utenti, /mod e /log si aggiungono come figlie con T-13, T-24 e T-25 (D-50).
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./shell/app-shell').then((m) => m.AppShell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        title: 'Home · FS25 Monitor',
        loadComponent: () => import('./home/home').then((m) => m.Home),
      },
    ],
  },
  // Un indirizzo sconosciuto riporta alla Home: se manca la sessione, il guard manda al login
  { path: '**', redirectTo: '' },
];
