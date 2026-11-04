import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  LinearScale,
  Tooltip,
} from 'chart.js';
import type { ChartConfig } from './charts/chart-config';

/*
 * Unico file che importa il codice di Chart.js. ChartCanvas lo carica con import(), quindi finisce in
 * un file a parte: la pagina di login non lo scarica (02-design.md §9.7). Un import('chart.js') diretto
 * porterebbe tutta la libreria, perché il bundler non saprebbe quali pezzi si usano (D-63).
 */

// Solo i componenti dei grafici di §9.7; la legenda è in HTML, quindi il plugin Legend non serve
Chart.register(
  DoughnutController,
  BarController,
  ArcElement,
  BarElement,
  CategoryScale,
  LinearScale,
  Tooltip,
);

/** Grafico già disegnato: ChartCanvas lo aggiorna con una nuova configurazione o lo elimina. */
export interface DrawnChart {
  update(config: ChartConfig): void;
  destroy(): void;
}

export function drawChart(canvas: HTMLCanvasElement, config: ChartConfig): DrawnChart {
  const chart = new Chart(canvas, config);
  return {
    update(next) {
      mergeData(chart.data, next.data);
      chart.options = next.options ?? {};
      chart.update();
    },
    destroy: () => chart.destroy(),
  };
}

/**
 * Copia i nuovi dati in quelli del grafico tenendo gli stessi oggetti dei dataset: con oggetti nuovi
 * Chart.js ridisegnerebbe l'anello da zero a ogni aggiornamento dello stato, cioè ogni 60 s.
 */
export function mergeData(current: ChartConfig['data'], next: ChartConfig['data']): void {
  current.labels = next.labels;
  next.datasets.forEach((dataset, index) => {
    const existing = current.datasets[index];
    current.datasets[index] = existing ? Object.assign(existing, dataset) : dataset;
  });
  current.datasets.length = next.datasets.length;
}
