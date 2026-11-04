/**
 * Descrizione di un grafico, senza Chart.js: la scrivono le funzioni pure di questa cartella
 * e la disegna `ChartCanvas` (02-design.md §9.7).
 */

/** Nome di una variabile CSS di colore, es. `--accent`: il colore vero lo legge `ChartCanvas` (D-63). */
export type ColorToken = `--${string}`;

/** Uno spicchio della ciambella, che è anche una voce della legenda HTML. */
export interface ChartSegment {
  readonly label: string;
  readonly value: number;
  readonly color: ColorToken;
}

export interface DoughnutSpec {
  readonly type: 'doughnut';
  /** Titolo della legenda, es. «Slot». */
  readonly title: string;
  /** Riassunto per gli screen reader: il canvas da solo non si legge (§9.7, P-08). */
  readonly ariaLabel: string;
  readonly segments: readonly ChartSegment[];
}

export type ChartSpec = DoughnutSpec;
