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
  /** Titolo del grafico, sopra la ciambella e la sua legenda, es. «Messaggi per impatto». */
  readonly title: string;
  /** Riassunto per gli screen reader: il canvas da solo non si legge (§9.7, P-08). */
  readonly ariaLabel: string;
  readonly segments: readonly ChartSegment[];
}

/** Una parte delle barre impilate, uguale per tutte le righe (es. «Alto»): colore e nome stanno nella legenda. */
export interface BarSeries {
  readonly label: string;
  readonly color: ColorToken;
}

/** Una barra orizzontale: i `values` seguono l'ordine delle `series`. */
export interface BarRow {
  readonly label: string;
  readonly values: readonly number[];
}

/** Barre orizzontali impilate (D-69: le 3 mod con più problemi, divise per impatto). */
export interface BarSpec {
  readonly type: 'bar';
  readonly title: string;
  readonly ariaLabel: string;
  readonly series: readonly BarSeries[];
  readonly rows: readonly BarRow[];
}

export type ChartSpec = DoughnutSpec | BarSpec;
