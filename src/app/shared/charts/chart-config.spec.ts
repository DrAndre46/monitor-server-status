import type { TooltipItem, TooltipModel } from 'chart.js';
import { describe, expect, it } from 'vitest';
import { buildChartConfig, type ChartTheme } from './chart-config';
import { sampleDoughnut } from './chart-spec.testing';

// Tema finto: ogni colore dice da quale variabile arriva, così si vede che nessuno è scritto a mano
const THEME: ChartTheme = {
  color: (token) => `colore(${token})`,
  fontFamily: 'font-di-prova',
  reducedMotion: false,
};

// Tutte le stringhe sotto chiavi che parlano di colore (backgroundColor, borderColor, titleColor…)
function colorValues(value: unknown, key = ''): string[] {
  if (typeof value === 'string') return /color|background/i.test(key) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap((item) => colorValues(item, key));
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([name, item]) => colorValues(item, name));
}

describe('buildChartConfig', () => {
  const config = buildChartConfig(sampleDoughnut(5, 8), THEME);

  it('mette etichette, valori e colori degli spicchi nella ciambella', () => {
    const [dataset] = config.data.datasets;

    expect(config.type).toBe('doughnut');
    expect(config.data.labels).toEqual(['Occupati', 'Liberi']);
    expect(dataset?.data).toEqual([5, 3]);
    expect(dataset?.backgroundColor).toEqual(['colore(--accent)', 'colore(--border)']);
    expect(dataset?.borderColor).toBe('colore(--surface)');
  });

  it('prende ogni colore dal tema, tooltip compreso: nessun colore scritto a mano (§9.7)', () => {
    const colors = colorValues(config);

    expect(colors.length).toBeGreaterThanOrEqual(7);
    expect(colors.every((color) => /^colore\(--[a-z-]+\)$/.test(color))).toBe(true);
    expect(config.options?.plugins?.tooltip).toMatchObject({
      backgroundColor: 'colore(--surface-raised)',
      titleColor: 'colore(--text)',
      bodyColor: 'colore(--text)',
      borderColor: 'colore(--border)',
      bodyFont: { family: 'font-di-prova' },
    });
  });

  it('il tooltip ha una sola riga, con lo stesso testo della legenda', () => {
    const callbacks = config.options?.plugins?.tooltip?.callbacks;
    // Chart.js chiama le callback sul modello del tooltip; qui non serve, basta un oggetto vuoto
    const model = {} as TooltipModel<'doughnut'>;
    const item = { label: 'Occupati', formattedValue: '5' } as TooltipItem<'doughnut'>;

    expect(callbacks?.title?.call(model, [item])).toBe('');
    expect(callbacks?.label?.call(model, item)).toBe('Occupati 5');
  });

  it("lascia l'animazione predefinita e la spegne se il sistema chiede meno movimento", () => {
    const still = buildChartConfig(sampleDoughnut(5, 8), { ...THEME, reducedMotion: true });

    expect(config.options).not.toHaveProperty('animation');
    expect(still.options?.animation).toBe(false);
  });
});
