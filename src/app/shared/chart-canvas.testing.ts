import type { Provider } from '@angular/core';
import { CHART_LOADER, type ChartDrawer } from './chart-canvas';
import type { ChartConfig } from './charts/chart-config';

/** Grafico finto: ricorda il canvas e ogni configurazione ricevuta. */
export interface FakeChart {
  readonly canvas: HTMLCanvasElement;
  /** La prima è quella della creazione, le altre arrivano dagli aggiornamenti. */
  readonly configs: ChartConfig[];
  destroyed: boolean;
}

/**
 * Sostituisce Chart.js nei test dei componenti: jsdom non ha un canvas vero, quindi Chart.js non
 * potrebbe disegnare e riempirebbe l'output di errori. Usato solo dai file *.spec.ts.
 */
export function provideFakeCharts(): {
  readonly charts: FakeChart[];
  readonly providers: Provider[];
} {
  const charts: FakeChart[] = [];
  const draw: ChartDrawer = (canvas, config) => {
    const chart: FakeChart = { canvas, configs: [config], destroyed: false };
    charts.push(chart);
    return {
      update: (next) => chart.configs.push(next),
      destroy: () => {
        chart.destroyed = true;
      },
    };
  };
  return { charts, providers: [{ provide: CHART_LOADER, useValue: () => Promise.resolve(draw) }] };
}
