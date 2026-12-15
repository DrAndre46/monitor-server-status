import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  viewChild,
} from '@angular/core';
import { Router, RouterOutlet, isActive } from '@angular/router';
import { AnalysisStore } from '../core/analysis-store';
import { CommandStore } from '../core/command-store';
import { ModHubStore } from '../core/modhub-store';
import { ModManageStore } from '../core/mod-manage-store';
import { StatusStore } from '../core/status-store';
import { Icon } from '../shared/icon';
import { NAV_ITEMS, NAV_MATCH, Sidebar } from './sidebar';
import { Topbar } from './topbar';

// Larghezza da cui la sidebar è fissa: la stessa del `@media (min-width: 900px)` di app-shell.css e topbar.css
const DESKTOP_MIN_WIDTH = 900;

/** Struttura delle pagine protette: sidebar, topbar, contenuto e menu mobile (D-30, 02-design.md §9.6). */
@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, Sidebar, Topbar, Icon],
  templateUrl: './app-shell.html',
  styleUrl: './app-shell.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Un solo StatusStore per topbar e pagine, che vive quanto la shell: dopo il logout la shell si
  // chiude e il polling si ferma (D-55). Lo stesso vale per l'AnalysisStore: Home e Mod leggono la stessa
  // analisi, che si cancella dalla sessione del browser quando la shell si chiude (D-82). Il CommandStore tiene
  // il dialogo di Ferma e Riavvia e la loro attesa di 60 s: stessa vita della shell (D-112). Il ModManageStore
  // tiene la gestione delle mod (elenco di GIANTS, scelte, dialogo e attesa di 60 s): lasciando la pagina Mod la
  // gestione resta com'era, e con il logout sparisce (D-119). Il ModHubStore tiene il catalogo ModHub e il dialogo
  // di Installa con la sua attesa fino a 3 minuti: stessa vita della shell (D-121)
  providers: [StatusStore, AnalysisStore, CommandStore, ModManageStore, ModHubStore],
  // Ascolta il resize della finestra, come $(window).on('resize', …) in AngularJS
  host: { '(window:resize)': 'closeMenuOnDesktop()' },
})
export class AppShell {
  private readonly router = inject(Router);
  private readonly menu = viewChild.required<ElementRef<HTMLDialogElement>>('menu');
  private readonly menuPanel = viewChild.required('menuPanel', {
    read: ElementRef<HTMLElement>,
  });

  // isActive() dà un signal che segue il router: il titolo cambia da solo a ogni navigazione
  private readonly navigation = NAV_ITEMS.map((item) => ({
    label: item.label,
    active: isActive(item.path, this.router, NAV_MATCH),
  }));

  /** Titolo della topbar: l'etichetta della voce attiva, la stessa evidenziata nella sidebar. */
  protected readonly heading = computed(
    () => this.navigation.find((entry) => entry.active())?.label ?? '',
  );

  // showModal() e non show(): il dialog modale blocca il resto della pagina e chiude con Esc
  protected openMenu(): void {
    this.menu().nativeElement.showModal();
    // showModal() metterebbe il focus sul ✕, che su iPhone resta cerchiato: va al pannello (D-102)
    this.menuPanel().nativeElement.focus();
  }

  protected closeMenu(): void {
    this.menu().nativeElement.close();
  }

  // Il pannello riempie il <dialog>: un tocco che arriva al dialog stesso è sul velo accanto (D-102)
  protected closeOnBackdrop(event: Event): void {
    if (event.target === this.menu().nativeElement) this.closeMenu();
  }

  // Se la finestra si allarga a menu aperto (es. si ruota un tablet) la sidebar fissa torna visibile:
  // il dialog modale resterebbe sopra la pagina senza più il ☰ per chiuderlo
  protected closeMenuOnDesktop(): void {
    const dialog = this.menu().nativeElement;
    if (dialog.open && window.innerWidth >= DESKTOP_MIN_WIDTH) dialog.close();
  }
}
