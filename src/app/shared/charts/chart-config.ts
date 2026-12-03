import type { ChartConfiguration, Scale, TooltipItem } from 'chart.js';
import type { BarSpec, ChartSpec, ColorToken, DoughnutSpec } from './chart-spec';

// Solo tipi da chart.js: questo file non porta la libreria nel bundle iniziale (§9.7)

/** Ciò che serve del tema per disegnare: `ChartCanvas` lo legge dalle variabili CSS (D-63). */
export interface ChartTheme {
  /** Valore della variabile nel tema attivo, già calcolato dal browser. */
  readonly color: (token: ColorToken) => string;
  readonly fontFamily: string;
  /** Vero se il sistema chiede meno movimento: niente animazione (D-63). */
  readonly reducedMotion: boolean;
}

export type DoughnutConfig = ChartConfiguration<'doughnut'>;
export type BarConfig = ChartConfiguration<'bar'>;
export type ChartConfig = ChartConfiguration<'doughnut' | 'bar'>;

/** Nomi delle mod più lunghi di così si accorciano sull'asse: il nome intero resta nella legenda HTML. */
export const MAX_AXIS_LABEL = 22;
/** Anche su un grafico stretto restano almeno questi caratteri. */
export const MIN_AXIS_LABEL = 8;

// Chart.js lascia ai nomi circa il 40% della larghezza e, se non ci stanno, li taglia a sinistra: a 360 px
// «FS25_Fendt_900_VarioS…» perdeva l'inizio. Si accorcia noi, in proporzione alla larghezza del grafico
// (circa 6,5 px per carattere a 12 px di testo), così il taglio cade a destra con i puntini
function axisLabelChars(chartWidth: number): number {
  const fit = Math.floor((chartWidth * 0.35) / 6.5);
  return Math.min(MAX_AXIS_LABEL, Math.max(MIN_AXIS_LABEL, fit));
}

function shorten(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Configurazione di Chart.js per il grafico descritto da `spec`, con tutti i colori presi dal tema. */
export function buildChartConfig(spec: ChartSpec, theme: ChartTheme): ChartConfig {
  return spec.type === 'doughnut' ? buildDoughnutConfig(spec, theme) : buildBarConfig(spec, theme);
}

/** Configurazione di Chart.js per una ciambella. */
export function buildDoughnutConfig(spec: DoughnutSpec, theme: ChartTheme): DoughnutConfig {
  return {
    type: 'doughnut',
    data: {
      labels: spec.segments.map((segment) => segment.label),
      datasets: [
        {
          data: spec.segments.map((segment) => segment.value),
          backgroundColor: spec.segments.map((segment) => theme.color(segment.color)),
          // Il bordo del colore del pannello stacca gli spicchi; quello predefinito è bianco fisso
          borderColor: theme.color('--surface'),
          borderWidth: 2,
        },
      ],
    },
    options: {
      // Larghezza e altezza le dà il riquadro nel CSS, non il rapporto predefinito di Chart.js
      maintainAspectRatio: false,
      cutout: '72%',
      locale: 'it-IT',
      ...doughnutMotionOf(theme),
      plugins: {
        tooltip: {
          ...tooltipOf(theme),
          callbacks: {
            // Una sola riga, con lo stesso testo della legenda: «Alto 212»
            title: () => '',
            label: (item: TooltipItem<'doughnut'>) => `${item.label} ${item.formattedValue}`,
          },
        },
      },
    },
  };
}

/** Configurazione di Chart.js per le barre orizzontali impilate: una serie per impatto, una barra per mod. */
export function buildBarConfig(spec: BarSpec, theme: ChartTheme): BarConfig {
  const labels = spec.rows.map((row) => row.label);
  return {
    type: 'bar',
    data: {
      labels,
      datasets: spec.series.map((series, index) => ({
        label: series.label,
        data: spec.rows.map((row) => row.values[index] ?? 0),
        backgroundColor: theme.color(series.color),
        // Il bordo del colore del pannello stacca i pezzi della stessa barra
        borderColor: theme.color('--surface'),
        borderWidth: 1,
        maxBarThickness: 18,
      })),
    },
    options: {
      indexAxis: 'y',
      maintainAspectRatio: false,
      locale: 'it-IT',
      ...motionOf(theme),
      scales: barScales(labels, theme),
      plugins: {
        tooltip: {
          ...tooltipOf(theme),
          callbacks: {
            // Titolo = nome intero della mod; riga = «Alto 60», come nella legenda
            title: (items: TooltipItem<'bar'>[]) => items[0]?.label ?? '',
            label: (item: TooltipItem<'bar'>) =>
              `${item.dataset.label ?? ''} ${item.formattedValue}`,
          },
        },
      },
    },
  };
}

type BarScales = NonNullable<BarConfig['options']>['scales'];

// Solo l'asse dei nomi: i numeri sono nella legenda HTML, quindi l'asse dei valori non si disegna
function barScales(labels: readonly string[], theme: ChartTheme): BarScales {
  return {
    x: { stacked: true, display: false, beginAtZero: true },
    y: {
      stacked: true,
      grid: { display: false },
      border: { display: false },
      ticks: {
        color: theme.color('--text'),
        font: { family: theme.fontFamily },
        // `this` è l'asse: da lì si legge la larghezza del grafico, che cambia con lo schermo
        callback(this: Scale, _value, index) {
          return shorten(labels[index] ?? '', axisLabelChars(this.chart.width));
        },
      },
    },
  };
}

/** Durata dell'anello che si chiude, la stessa dei numeri che salgono (G, D-94). */
export const DOUGHNUT_ANIMATION_MS = 900;

// G: l'anello si chiude e rimbalza appena oltre il punto d'arrivo; con meno movimento niente (D-63, D-94)
function doughnutMotionOf(theme: ChartTheme): {
  animation: false | { duration: number; easing: 'easeOutBack' };
} {
  if (theme.reducedMotion) return { animation: false };
  return { animation: { duration: DOUGHNUT_ANIMATION_MS, easing: 'easeOutBack' } };
}

// Con meno movimento si spegne l'animazione; altrimenti resta quella predefinita (D-63)
function motionOf(theme: ChartTheme): { animation?: false } {
  return theme.reducedMotion ? { animation: false } : {};
}

// Il tooltip predefinito è nero con testo bianco in entrambi i temi: qui segue i token
function tooltipOf(theme: ChartTheme) {
  const font = { family: theme.fontFamily };
  return {
    backgroundColor: theme.color('--surface-raised'),
    titleColor: theme.color('--text'),
    bodyColor: theme.color('--text'),
    borderColor: theme.color('--border'),
    borderWidth: 1,
    // Sfondo del quadratino di colore: quello predefinito è bianco fisso
    multiKeyBackground: theme.color('--surface-raised'),
    titleFont: font,
    bodyFont: font,
  };
}
