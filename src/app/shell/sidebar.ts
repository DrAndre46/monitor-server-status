import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import { IsActiveMatchOptions, RouterLink, RouterLinkActive } from '@angular/router';
import { Icon, type IconName } from '../shared/icon';

export interface NavItem {
  readonly path: string;
  readonly label: string;
  readonly icon: IconName;
}

// Le pagine del sito (R-06, 02-design.md §9.1): una sola lista per sidebar, menu mobile e titolo
// della topbar. /utenti esiste da T-13; /mod e /log arrivano con T-25 e T-24 e fino ad allora riportano alla Home (D-50).
export const NAV_ITEMS: readonly NavItem[] = [
  { path: '/', label: 'Home', icon: 'home' },
  { path: '/utenti', label: 'Utenti online', icon: 'users' },
  { path: '/mod', label: 'Mod', icon: 'mods' },
  { path: '/log', label: 'Log', icon: 'log' },
];

// Percorso esatto, così "/" non resta attiva su ogni pagina; query ignorata, così /log?mod=… evidenzia Log
export const NAV_MATCH: IsActiveMatchOptions = {
  paths: 'exact',
  queryParams: 'ignored',
  matrixParams: 'ignored',
  fragment: 'ignored',
};

/** Nome del sito e voci di navigazione, con la voce della pagina aperta evidenziata (R-06, D-30). */
@Component({
  selector: 'app-sidebar',
  imports: [RouterLink, RouterLinkActive, Icon],
  templateUrl: './sidebar.html',
  styleUrl: './sidebar.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Sidebar {
  /** Emesso quando si sceglie una voce: nel menu mobile serve a chiuderlo. */
  readonly itemSelected = output();

  protected readonly items = NAV_ITEMS;
  protected readonly match = NAV_MATCH;
}
