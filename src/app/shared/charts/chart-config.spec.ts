import type { Scale, TooltipItem, TooltipModel } from 'chart.js';
import { describe, expect, it } from 'vitest';
import {
  MAX_AXIS_LABEL,
  MIN_AXIS_LABEL,
  type BarConfig,
  buildBarConfig,
  buildChartConfig,
  buildDoughnutConfig,
  type ChartTheme,
} from './chart-config';
import { report } from '../../core/analysis.testing';
import { sampleDoughnut } from './chart-spec.testing';
import { buildTopModsChart } from './top-mods-chart';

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

describe('buildDoughnutConfig', () => {
  const config = buildDoughnutConfig(sampleDoughnut(5, 8), THEME);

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

  it("anima l'anello con un rimbalzo e non anima se il sistema chiede meno movimento", () => {
    const still = buildDoughnutConfig(sampleDoughnut(5, 8), { ...THEME, reducedMotion: true });

    expect(config.options?.animation).toEqual({ duration: 900, easing: 'easeOutBack' });
    expect(still.options?.animation).toBe(false);
  });
});

describe('buildBarConfig', () => {
  const spec = buildTopModsChart([
    report('FS25_Crai2', { alto: 60, medio: 40, basso: 18 }),
    report('FS25_EsempioMod', { alto: 30, medio: 10, basso: 24 }),
  ]);
  const config = buildBarConfig(spec, THEME);

  it('è un grafico a barre orizzontali impilate, una barra per mod', () => {
    expect(config.type).toBe('bar');
    expect(config.options?.indexAxis).toBe('y');
    expect(config.data.labels).toEqual(['FS25_Crai2', 'FS25_EsempioMod']);
    expect(config.options?.scales?.['x']).toMatchObject({ stacked: true, display: false });
    expect(config.options?.scales?.['y']).toMatchObject({ stacked: true });
  });

  it('ha una serie per impatto, con i valori di ogni mod nell’ordine delle barre', () => {
    const datasets = config.data.datasets;

    expect(datasets.map((dataset) => dataset.label)).toEqual(['Alto', 'Medio', 'Basso']);
    expect(datasets.map((dataset) => dataset.data)).toEqual([
      [60, 30],
      [40, 10],
      [18, 24],
    ]);
    expect(datasets.map((dataset) => dataset.backgroundColor)).toEqual([
      'colore(--impact-high)',
      'colore(--impact-medium)',
      'colore(--impact-low)',
    ]);
  });

  it('prende ogni colore dal tema, assi e tooltip compresi: nessun colore scritto a mano (§9.7)', () => {
    const colors = colorValues(config);

    expect(colors.length).toBeGreaterThanOrEqual(10);
    expect(colors.every((color) => /^colore\(--[a-z-]+\)$/.test(color))).toBe(true);
    expect(config.options?.scales?.['y']).toMatchObject({
      ticks: { color: 'colore(--text)', font: { family: 'font-di-prova' } },
    });
  });

  // Chart.js chiama la callback sull'asse: qui basta un asse finto con la larghezza del grafico
  const axisLabel = (cfg: BarConfig, width: number, index = 0): string =>
    String(
      cfg.options?.scales?.['y']?.ticks?.callback?.call(
        { chart: { width } } as unknown as Scale,
        index,
        index,
        [],
      ),
    );

  it('accorcia sull’asse i nomi lunghi, con i puntini; il tooltip mostra quello intero', () => {
    const long = 'FS25_UnaModConUnNomeTecnicoLunghissimo';
    const longConfig = buildBarConfig(buildTopModsChart([report(long, { alto: 1 })]), THEME);
    const label = axisLabel(longConfig, 600);

    expect(label).toHaveLength(MAX_AXIS_LABEL);
    expect(label.endsWith('…')).toBe(true);
    expect(long.startsWith(label.slice(0, -1))).toBe(true);
    const tooltip = longConfig.options?.plugins?.tooltip?.callbacks;
    const model = {} as TooltipModel<'bar'>;
    const item = {
      label: long,
      dataset: { label: 'Alto' },
      formattedValue: '1',
    } as TooltipItem<'bar'>;
    expect(tooltip?.title?.call(model, [item])).toBe(long);
    expect(tooltip?.label?.call(model, item)).toBe('Alto 1');
  });

  it('su un grafico stretto (telefono) accorcia di più, ma mai sotto il minimo', () => {
    const long = 'FS25_Fendt_900_VarioS4_edit';
    const longConfig = buildBarConfig(buildTopModsChart([report(long, { alto: 1 })]), THEME);

    expect(axisLabel(longConfig, 296).length).toBeLessThan(axisLabel(longConfig, 600).length);
    expect(axisLabel(longConfig, 296)).toBe('FS25_Fendt_900…');
    expect(axisLabel(longConfig, 40)).toHaveLength(MIN_AXIS_LABEL);
  });

  it('non accorcia i nomi corti', () => {
    expect(axisLabel(config, 296)).toBe('FS25_Crai2');
  });

  it('buildChartConfig sceglie la configurazione in base al tipo di grafico', () => {
    expect(buildChartConfig(spec, THEME).type).toBe('bar');
    expect(buildChartConfig(sampleDoughnut(5, 8), THEME).type).toBe('doughnut');
  });

  it('spegne l’animazione se il sistema chiede meno movimento', () => {
    const still = buildBarConfig(spec, { ...THEME, reducedMotion: true });

    expect(config.options).not.toHaveProperty('animation');
    expect(still.options?.animation).toBe(false);
  });
});
