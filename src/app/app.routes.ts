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
    // sola (D-50).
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
      {
        path: 'utenti',
        title: 'Utenti online · FS25 Monitor',
        loadComponent: () => import('./players/players').then((m) => m.Players),
      },
      {
        path: 'mod',
        title: 'Mod · FS25 Monitor',
        loadComponent: () => import('./mods/mods').then((m) => m.Mods),
      },
      {
        // Il filtro per mod sta nell'indirizzo: /log?mod=NOME (D-83)
        path: 'log',
        title: 'Log · FS25 Monitor',
        loadComponent: () => import('./log/log').then((m) => m.Log),
      },
    ],
  },
  // Un indirizzo sconosciuto riporta alla Home: se manca la sessione, il guard manda al login
  { path: '**', redirectTo: '' },
];
