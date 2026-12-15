import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

// Icone a tratto su una griglia 24×24, scritte da noi (§9.5): ognuna è un elenco di tracciati SVG.
// Si usano solo i tracciati `d`, così il template non inserisce mai HTML e non serve il sanitizer.
export const ICONS = {
  // Voci della sidebar
  home: ['M3 11l9-8 9 8', 'M5 10v10h14V10', 'M10 20v-6h4v6'],
  users: [
    'M9 4.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
    'M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6',
    'M16 5a3.2 3.2 0 0 1 0 6.2',
    'M18 14.4c2 0.6 3.5 2.5 3.5 5.6',
  ],
  mods: ['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M4 7.5l8 4.5 8-4.5', 'M12 12v9'],
  log: ['M6 3h8l5 5v13H6z', 'M14 3v5h5', 'M9 13h7', 'M9 17h7'],
  // Stati del server (§9.4)
  play: ['M7 4.5v15l12-7.5z'],
  pause: ['M7 5h3v14H7z', 'M14 5h3v14h-3z'],
  sync: [
    'M4 12a8 8 0 0 1 13.7-5.7L20 8.5',
    'M20 4v4.5h-4.5',
    'M20 12a8 8 0 0 1-13.7 5.7L4 15.5',
    'M4 20v-4.5h4.5',
  ],
  stop: ['M6 6h12v12H6z'],
  'antenna-off': [
    'M12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z',
    'M12 13.5V21',
    'M7.8 16.2a6 6 0 0 1 0-8.4',
    'M16.2 7.8a6 6 0 0 1 0 8.4',
    'M4 4l16 16',
  ],
  // Indicatori della Home: linea a zig-zag per il Ping (D-57)
  activity: ['M3 12h4l3-8 4 16 3-8h4'],
  // Topbar e azioni
  menu: ['M4 6h16', 'M4 12h16', 'M4 18h16'],
  refresh: ['M20 12a8 8 0 1 1-2.3-5.7L20 8.5', 'M20 4v4.5h-4.5'],
  logout: ['M9 4H5v16h4', 'M16 8l4 4-4 4', 'M20 12H9'],
  close: ['M6 6l12 12', 'M18 6L6 18'],
  alert: ['M12 3.5l9.5 16.5h-19z', 'M12 10v4.5', 'M12 17.5v0.01'],
  check: ['M5 12.5l4.5 4.5L19 7.5'],
  search: ['M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13z', 'M15.5 15.5L20 20'],
  // Gestione delle mod (T-51): elimina e mod richiesta da altre mod
  trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v5', 'M14 11v5'],
  lock: ['M6 11h12v9H6z', 'M8.5 11V8a3.5 3.5 0 0 1 7 0v3', 'M12 15v2'],
  // Installa da ModHub (T-52): scarica, link, pagine del catalogo e apertura in un'altra scheda
  download: ['M12 4v11', 'M7.5 11l4.5 4.5 4.5-4.5', 'M5 20h14'],
  link: [
    'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1',
    'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  ],
  'chevron-left': ['M15 5l-7 7 7 7'],
  'chevron-right': ['M9 5l7 7-7 7'],
  external: ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v6H4V6h6'],
} as const satisfies Record<string, readonly string[]>;

export type IconName = keyof typeof ICONS;

// `Object.hasOwn` evita che nomi come "constructor" peschino dal prototipo dell'oggetto
function findPaths(name: string): readonly string[] | null {
  return Object.hasOwn(ICONS, name) ? ICONS[name as IconName] : null;
}

/** Icona SVG inline scelta per nome. Un nome sconosciuto non disegna nulla. */
@Component({
  selector: 'app-icon',
  templateUrl: './icon.html',
  styleUrl: './icon.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Icon {
  readonly name = input.required<string>();

  protected readonly paths = computed(() => findPaths(this.name()));
}
