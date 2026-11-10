import type { ChartConfiguration, TooltipItem } from 'chart.js';
import type { ChartSpec, ColorToken } from './chart-spec';

// Solo tipi da chart.js: questo file non porta la libreria nel bundle iniziale (§9.7)

/** Ciò che serve del tema per disegnare: `ChartCanvas` lo legge dalle variabili CSS (D-63). */
export interface ChartTheme {
  /** Valore della variabile nel tema attivo, già calcolato dal browser. */
  readonly color: (token: ColorToken) => string;
  readonly fontFamily: string;
  /** Vero se il sistema chiede meno movimento: niente animazione (D-63). */
  readonly reducedMotion: boolean;
}

export type ChartConfig = ChartConfiguration<'doughnut'>;

type TooltipConfig = NonNullable<NonNullable<ChartConfig['options']>['plugins']>['tooltip'];

/** Configurazione di Chart.js per una ciambella, con tutti i colori presi dal tema. */
export function buildChartConfig(spec: ChartSpec, theme: ChartTheme): ChartConfig {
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
      ...(theme.reducedMotion ? { animation: false as const } : {}),
      plugins: { tooltip: tooltipOf(theme) },
    },
  };
}

// Il tooltip predefinito è nero con testo bianco in entrambi i temi: qui segue i token
function tooltipOf(theme: ChartTheme): TooltipConfig {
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
    callbacks: {
      // Una sola riga, con lo stesso testo della legenda: «Occupati 5»
      title: () => '',
      label: (item: TooltipItem<'doughnut'>) => `${item.label} ${item.formattedValue}`,
    },
  };
}
