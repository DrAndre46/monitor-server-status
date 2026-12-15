import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/** Una voce dell'interruttore. */
export interface SegmentOption<T extends string = string> {
  readonly id: T;
  readonly label: string;
}

/**
 * Interruttore a scelta singola con i segmenti di Material 3 (T-52, D-121): due o tre voci affiancate, quella scelta
 * piena. Sono radio nativi, come i chip di `FilterChips`: tastiera e screen reader funzionano senza codice in più.
 * Non tiene lo stato: riceve la voce scelta e comunica quella nuova.
 */
@Component({
  selector: 'app-segmented',
  templateUrl: './segmented.html',
  styleUrl: './segmented.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Segmented<T extends string> {
  /** Nome del gruppo per gli screen reader: non si vede. */
  readonly legend = input.required<string>();
  /** Attributo `name` dei radio: diverso per ogni interruttore della pagina. */
  readonly name = input.required<string>();
  readonly options = input.required<readonly SegmentOption<T>[]>();
  readonly selected = input.required<T>();
  readonly selectedChange = output<T>();
}
