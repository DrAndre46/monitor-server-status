import type { DoughnutSpec } from './chart-spec';

/**
 * Ciambella di prova per i test di `ChartCanvas` e `buildChartConfig`: dati finti, nessun legame con la Home.
 * Prima i test usavano l'anello degli slot, tolto in M1 (D-67); la spec vera arriva con i grafici del log (T-23).
 */
export function sampleDoughnut(used: number, total: number): DoughnutSpec {
  return {
    type: 'doughnut',
    title: 'Slot',
    ariaLabel: `Slot occupati: ${used} su ${total}`,
    segments: [
      { label: 'Occupati', value: used, color: '--accent' },
      { label: 'Liberi', value: Math.max(0, total - used), color: '--border' },
    ],
  };
}
