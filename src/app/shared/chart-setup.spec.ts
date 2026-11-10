import { Chart } from 'chart.js';
import { describe, expect, it } from 'vitest';
import { mergeData } from './chart-setup';
import type { ChartConfig } from './charts/chart-config';

// Chart.js in jsdom si importa, ma non disegna (manca il canvas): qui si prova solo la registrazione
describe('chart-setup', () => {
  it('registra solo i componenti di 02-design.md §9.7', () => {
    const registry = Chart.registry;

    for (const id of ['doughnut', 'bar']) expect(registry.getController(id)).toBeDefined();
    for (const id of ['arc', 'bar']) expect(registry.getElement(id)).toBeDefined();
    for (const id of ['category', 'linear']) expect(registry.getScale(id)).toBeDefined();
    expect(registry.getPlugin('tooltip')).toBeDefined();

    // Tutto il resto resta fuori, legenda di Chart.js compresa (è in HTML)
    expect(() => registry.getController('line')).toThrow();
    expect(() => registry.getElement('point')).toThrow();
    expect(() => registry.getScale('time')).toThrow();
    expect(registry.plugins.get('legend')).toBeUndefined();
    expect(registry.plugins.get('title')).toBeUndefined();
  });

  it('aggiorna i dati tenendo gli stessi oggetti dei dataset, così il grafico non riparte da zero', () => {
    const dataset = { data: [5, 3], backgroundColor: ['a', 'b'] };
    const current: ChartConfig['data'] = { labels: ['Occupati', 'Liberi'], datasets: [dataset] };

    mergeData(current, {
      labels: ['Occupati', 'Liberi'],
      datasets: [{ data: [6, 2], backgroundColor: ['c', 'd'] }],
    });

    expect(current.datasets[0]).toBe(dataset);
    expect(dataset).toEqual({ data: [6, 2], backgroundColor: ['c', 'd'] });
  });

  it('aggiunge e toglie i dataset quando cambia il loro numero', () => {
    const current: ChartConfig['data'] = { labels: [], datasets: [{ data: [1] }, { data: [2] }] };

    mergeData(current, { labels: ['x'], datasets: [{ data: [3] }] });

    expect(current).toEqual({ labels: ['x'], datasets: [{ data: [3] }] });
  });
});
