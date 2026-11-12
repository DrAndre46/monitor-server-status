import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  DestroyRef,
  ElementRef,
  InjectionToken,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  untracked,
  viewChild,
} from '@angular/core';
import type { DrawnChart } from './chart-setup';
import { buildChartConfig, type ChartConfig, type ChartTheme } from './charts/chart-config';
import type { ChartSegment, ChartSpec, ColorToken } from './charts/chart-spec';

/** Riga della legenda delle barre: il nome, il totale e le parti per impatto con il loro colore. */
interface LegendRow {
  readonly label: string;
  readonly total: number;
  readonly parts: readonly ChartSegment[];
}

/** Disegna un grafico su un canvas: in produzione con Chart.js, nei test con un finto. */
export type ChartDrawer = (canvas: HTMLCanvasElement, config: ChartConfig) => DrawnChart;

/**
 * Carica Chart.js con import() solo quando serve un grafico: la pagina di login non lo scarica (§9.7).
 * È un token perché i test girano in jsdom, che non ha un canvas vero, e lo sostituiscono con un finto.
 */
export const CHART_LOADER = new InjectionToken<() => Promise<ChartDrawer>>('CHART_LOADER', {
  providedIn: 'root',
  factory: () => () => import('./chart-setup').then((setup) => setup.drawChart),
});

/**
 * Grafico Chart.js con la sua legenda HTML (02-design.md §9.7, D-63): una ciambella o barre orizzontali.
 * Il canvas ha `role="img"` e un `aria-label`; la legenda ripete etichette e numeri, quindi il colore
 * non è l'unico indicatore (P-08). Il contenuto (`<ng-content>`) va al centro della ciambella.
 * I colori si leggono dalle variabili CSS e si rileggono quando il sistema cambia tema.
 */
@Component({
  selector: 'app-chart-canvas',
  templateUrl: './chart-canvas.html',
  styleUrl: './chart-canvas.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Le barre occupano tutta la larghezza, con un'altezza di una riga per barra (chart-canvas.css)
  host: { '[class.bar]': 'isBar()', '[style.--chart-rows]': 'rowCount()' },
})
export class ChartCanvas {
  readonly spec = input.required<ChartSpec>();

  // Il template non può restringere il tipo di `spec`: due computed danno già la parte giusta, o null
  protected readonly segments = computed(() => {
    const spec = this.spec();
    return spec.type === 'doughnut' ? spec.segments : null;
  });
  protected readonly rows = computed<readonly LegendRow[]>(() => {
    const spec = this.spec();
    if (spec.type !== 'bar') return [];
    return spec.rows.map((row) => ({
      label: row.label,
      total: row.values.reduce((sum, value) => sum + value, 0),
      parts: spec.series.map((series, index) => ({
        label: series.label,
        value: row.values[index] ?? 0,
        color: series.color,
      })),
    }));
  });
  protected readonly isBar = computed(() => this.spec().type === 'bar');
  protected readonly rowCount = computed(() => this.rows().length);

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly document = inject(DOCUMENT);
  private readonly load = inject(CHART_LOADER);
  private chart: DrawnChart | null = null;
  // Stesso oggetto per aggiungere e togliere il listener: matchMedia ne crea uno a ogni chiamata
  private scheme: MediaQueryList | null = null;
  private destroyed = false;
  private readonly onThemeChange = (): void => this.redraw(this.spec());

  constructor() {
    // Ogni nuovo stato dell'API aggiorna il grafico già disegnato, senza ricrearlo
    effect(() => {
      const spec = this.spec();
      untracked(() => this.redraw(spec));
    });
    // Il canvas esiste solo dopo il primo disegno della pagina
    afterNextRender(() => void this.draw());
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  /** Colore del quadratino della legenda: la stessa variabile dello spicchio. */
  protected swatch(color: ColorToken): string {
    return `var(${color})`;
  }

  private async draw(): Promise<void> {
    let drawChart: ChartDrawer;
    try {
      drawChart = await this.load();
    } catch {
      // Senza Chart.js (rete assente) resta la legenda, che ha già tutti i numeri
      return;
    }
    if (this.destroyed) return;
    this.chart = drawChart(this.canvas().nativeElement, this.configOf(this.spec()));
    this.scheme = this.media('(prefers-color-scheme: light)');
    this.scheme?.addEventListener('change', this.onThemeChange);
  }

  private redraw(spec: ChartSpec): void {
    this.chart?.update(this.configOf(spec));
  }

  private stop(): void {
    this.destroyed = true;
    this.scheme?.removeEventListener('change', this.onThemeChange);
    this.chart?.destroy();
    this.chart = null;
  }

  private configOf(spec: ChartSpec): ChartConfig {
    return buildChartConfig(spec, this.theme());
  }

  // I token stanno in :root (tokens.css): il browser dà già il valore del tema attivo
  private theme(): ChartTheme {
    const style = this.document.defaultView?.getComputedStyle(this.document.documentElement);
    const read = (name: string): string => style?.getPropertyValue(name).trim() ?? '';
    return {
      color: read,
      fontFamily: read('--font-family'),
      reducedMotion: this.media('(prefers-reduced-motion: reduce)')?.matches ?? false,
    };
  }

  // jsdom non ha matchMedia: senza, il grafico resta con il tema e il movimento letti all'inizio
  private media(query: string): MediaQueryList | null {
    return this.document.defaultView?.matchMedia?.(query) ?? null;
  }
}
