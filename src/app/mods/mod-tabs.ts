import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  input,
  output,
  viewChildren,
} from '@angular/core';

export type ModsTab = 'elenco' | 'problemi' | 'conflitti' | 'non-aggiunte';

export interface TabItem {
  readonly id: ModsTab;
  readonly label: string;
  /** Nome più corto, al posto di `label` sotto i 600 px (D-101). */
  readonly compactLabel?: string;
  /** `null` quando il numero non si sa (si mostra «—»). */
  readonly count: number | null;
}

// La scheda su cui porta un tasto, a giro; null per i tasti che non spostano
function targetIndex(key: string, index: number, length: number): number | null {
  if (key === 'ArrowRight') return (index + 1) % length;
  if (key === 'ArrowLeft') return (index - 1 + length) % length;
  if (key === 'Home') return 0;
  if (key === 'End') return length - 1;
  return null;
}

/**
 * Schede della pagina Mod (D-99): le schede principali di Material 3, ognuna con il suo numero, agganciate
 * sotto la topbar. Sotto i 600 px sono larghe uguali, con il numero sotto il nome; da 600 px sono larghe
 * quanto il contenuto, con il numero in un pallino accanto al nome (D-101). Seguono il modello ARIA delle schede: Tab raggiunge solo quella scelta, frecce, Inizio e
 * Fine passano alle altre e le aprono. Il pannello di una scheda `x` ha `id="mod-panel-x"`.
 */
@Component({
  selector: 'app-mod-tabs',
  templateUrl: './mod-tabs.html',
  styleUrl: './mod-tabs.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModTabs {
  readonly tabs = input.required<readonly TabItem[]>();
  readonly selected = input.required<ModsTab>();
  readonly selectedChange = output<ModsTab>();

  private readonly buttons = viewChildren<ElementRef<HTMLButtonElement>>('button');

  protected onKeydown(event: KeyboardEvent, index: number): void {
    const next = targetIndex(event.key, index, this.tabs().length);
    const tab = next === null ? undefined : this.tabs()[next];
    if (next === null || tab === undefined) return;
    // Senza, Inizio e Fine scorrerebbero anche la pagina
    event.preventDefault();
    this.selectedChange.emit(tab.id);
    this.buttons()[next]?.nativeElement.focus();
  }
}
