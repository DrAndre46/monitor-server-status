import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/** Una voce del filtro; `count` è `null` quando il numero non si sa (si mostra «—»). */
export interface ChipOption<T extends string = string> {
  readonly id: T;
  readonly label: string;
  readonly count: number | null;
}

/**
 * Filtro a scelta singola con i chip di Material 3 (D-99), ognuno con il suo numero. Sono radio nativi:
 * tastiera e screen reader funzionano senza codice in più. Non tiene lo stato: riceve la voce scelta e
 * comunica quella nuova. Ciò che sta dentro il tag finisce sotto i chip, nello stesso gruppo.
 */
@Component({
  selector: 'app-filter-chips',
  templateUrl: './filter-chips.html',
  styleUrl: './filter-chips.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FilterChips<T extends string> {
  /** Nome del gruppo, scritto sopra i chip. */
  readonly legend = input.required<string>();
  /** Attributo `name` dei radio: diverso per ogni filtro della pagina. */
  readonly name = input.required<string>();
  readonly options = input.required<readonly ChipOption<T>[]>();
  readonly selected = input.required<T>();
  readonly selectedChange = output<T>();
}
