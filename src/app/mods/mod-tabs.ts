import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  input,
  output,
  viewChild,
  viewChildren,
} from '@angular/core';
import { elasticSpan, type Span, type TabMotion } from './tab-motion';

export type ModsTab = 'elenco' | 'problemi' | 'conflitti' | 'non-aggiunte';

/** Le schede da sinistra a destra: decide anche da che parte scorrono le sezioni (D-103). */
export const TAB_ORDER: readonly ModsTab[] = ['elenco', 'problemi', 'conflitti', 'non-aggiunte'];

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
 * Fine passano alle altre e le aprono. Il pannello di una scheda `x` ha `id="mod-panel-x"`. Durante il
 * passaggio da una scheda all'altra la barra sotto è elastica (D-103).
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
  private readonly bar = viewChild<ElementRef<HTMLElement>>('bar');
  private readonly indicator = viewChild<ElementRef<HTMLElement>>('indicator');

  /** Mette la barra a metà strada tra due schede; con `null` torna quella della scheda aperta. */
  showMotion(motion: TabMotion<ModsTab> | null): void {
    const bar = this.bar()?.nativeElement;
    const indicator = this.indicator()?.nativeElement;
    if (!bar || !indicator) return;
    const from = motion && this.span(bar, motion.from);
    const to = motion && this.span(bar, motion.to);
    bar.classList.toggle('moving', motion !== null);
    indicator.hidden = motion === null;
    if (!motion || !from || !to) return;
    const { left, right } = elasticSpan(from, to, motion.progress);
    indicator.style.left = `${left}px`;
    indicator.style.width = `${right - left}px`;
  }

  // Dove stanno nome e numero di una scheda, misurati dentro la barra, anche se è scorsa
  private span(bar: HTMLElement, id: ModsTab): Span | null {
    const index = this.tabs().findIndex((tab) => tab.id === id);
    const content = this.buttons()[index]?.nativeElement.querySelector('.content');
    if (!content) return null;
    const start = bar.getBoundingClientRect().left - bar.scrollLeft;
    const box = content.getBoundingClientRect();
    return { left: box.left - start, right: box.right - start };
  }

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
