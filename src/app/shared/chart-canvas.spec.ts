import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CHART_LOADER, ChartCanvas } from './chart-canvas';
import { type FakeChart, provideFakeCharts } from './chart-canvas.testing';
import { report } from '../core/analysis.testing';
import type { ChartSpec } from './charts/chart-spec';
import { sampleDoughnut } from './charts/chart-spec.testing';
import { buildTopModsChart } from './charts/top-mods-chart';

// Ospite di prova: passa una spec finta e mette un testo al centro
@Component({
  imports: [ChartCanvas],
  template: `<app-chart-canvas [spec]="spec()"
    ><span class="inside">5 / 8</span></app-chart-canvas
  >`,
})
class Host {
  readonly spec = signal<ChartSpec>(sampleDoughnut(5, 8));
}

/** MediaQueryList finta: `change()` simula il cambio di tema del sistema. */
class FakeMediaQuery extends EventTarget {
  constructor(
    readonly media: string,
    public matches = false,
  ) {
    super();
  }
  change(matches: boolean): void {
    this.matches = matches;
    this.dispatchEvent(new Event('change'));
  }
}

const view = document.defaultView as Window;
const root = document.documentElement;
let queries: Map<string, FakeMediaQuery>;

// jsdom non ha matchMedia: lo si aggiunge alla finestra, un oggetto per ogni query
function installMatchMedia(): void {
  queries = new Map();
  const matchMedia = (query: string): FakeMediaQuery => {
    const found = queries.get(query) ?? new FakeMediaQuery(query);
    queries.set(query, found);
    return found;
  };
  Object.defineProperty(view, 'matchMedia', { configurable: true, value: matchMedia });
}

// I token del tema come li definirebbe tokens.css in :root
function setTheme(accent: string): void {
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--border', 'rgb(2, 2, 2)');
  root.style.setProperty('--surface', 'rgb(3, 3, 3)');
  root.style.setProperty('--font-family', 'system-ui');
}

// Aspetta il disegno della pagina e il caricamento (finto) di Chart.js, che è asincrono
async function settle(fixture: { whenStable(): Promise<unknown> }): Promise<void> {
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve));
}

async function render(fake = provideFakeCharts()) {
  TestBed.configureTestingModule({ providers: fake.providers });
  const fixture = TestBed.createComponent(Host);
  await settle(fixture);
  const element = fixture.nativeElement as HTMLElement;
  const chart = (): FakeChart | undefined => fake.charts[0];
  return { fixture, element, chart, charts: fake.charts };
}

const lastConfig = (chart: FakeChart | undefined) => chart?.configs.at(-1);
const colorsOf = (chart: FakeChart | undefined) =>
  lastConfig(chart)?.data.datasets[0]?.backgroundColor;

describe('ChartCanvas', () => {
  beforeEach(() => {
    installMatchMedia();
    setTheme('rgb(1, 1, 1)');
  });

  afterEach(() => {
    Reflect.deleteProperty(view, 'matchMedia');
    root.removeAttribute('style');
  });

  it('il canvas ha role="img" e un aria-label riassuntivo (§9.7)', async () => {
    const { element } = await render();

    const canvas = element.querySelector('canvas');
    expect(canvas?.getAttribute('role')).toBe('img');
    expect(canvas?.getAttribute('aria-label')).toBe('Slot occupati: 5 su 8');
  });

  it('mostra la legenda in HTML con titolo, etichette, numeri e colore di ogni spicchio', async () => {
    const { element } = await render();

    expect(element.querySelector('.title')?.textContent?.trim()).toBe('Slot');
    const items = Array.from(element.querySelectorAll('.item'));
    expect(items.map((item) => item.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Occupati 5',
      'Liberi 3',
    ]);
    const swatches = items.map((item) => item.querySelector<HTMLElement>('.swatch'));
    expect(swatches.map((swatch) => swatch?.style.backgroundColor)).toEqual([
      'var(--accent)',
      'var(--border)',
    ]);
  });

  it('mette il contenuto al centro della ciambella', async () => {
    const { element } = await render();

    expect(element.querySelector('.center .inside')?.textContent).toBe('5 / 8');
  });

  it('disegna sul proprio canvas con i colori letti dalle variabili CSS', async () => {
    const { element, chart } = await render();

    expect(chart()?.canvas).toBe(element.querySelector('canvas'));
    expect(colorsOf(chart())).toEqual(['rgb(1, 1, 1)', 'rgb(2, 2, 2)']);
    expect(lastConfig(chart())?.data.datasets[0]?.borderColor).toBe('rgb(3, 3, 3)');
  });

  it('con nuovi dati aggiorna lo stesso grafico, senza crearne un altro', async () => {
    const { fixture, chart, charts } = await render();
    fixture.componentInstance.spec.set(sampleDoughnut(6, 8));
    await settle(fixture);

    expect(charts).toHaveLength(1);
    expect(lastConfig(chart())?.data.datasets[0]?.data).toEqual([6, 2]);
  });

  it('quando il sistema cambia tema rilegge i colori', async () => {
    const { chart } = await render();
    setTheme('rgb(9, 9, 9)');
    queries.get('(prefers-color-scheme: light)')?.change(true);

    expect(colorsOf(chart())).toEqual(['rgb(9, 9, 9)', 'rgb(2, 2, 2)']);
  });

  it('spegne l’animazione se il sistema chiede meno movimento', async () => {
    queries.set('(prefers-reduced-motion: reduce)', new FakeMediaQuery('reduce', true));
    const { chart } = await render();

    expect(lastConfig(chart())?.options?.animation).toBe(false);
  });

  it('quando sparisce elimina il grafico e smette di ascoltare il tema', async () => {
    const { fixture, chart } = await render();
    fixture.destroy();
    queries.get('(prefers-color-scheme: light)')?.change(true);

    expect(chart()?.destroyed).toBe(true);
    expect(chart()?.configs).toHaveLength(1);
  });

  it('se Chart.js non si carica resta la legenda, senza errori', async () => {
    TestBed.configureTestingModule({
      providers: [{ provide: CHART_LOADER, useValue: () => Promise.reject(new Error('rete')) }],
    });
    const fixture = TestBed.createComponent(Host);
    await settle(fixture);

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelectorAll('.item')).toHaveLength(2);
  });
});

describe('ChartCanvas a barre', () => {
  const spec = buildTopModsChart([
    report('FS25_Crai2', { alto: 60, medio: 40, basso: 18 }),
    report('FS25_EsempioMod', { alto: 30, medio: 10, basso: 24 }),
  ]);

  beforeEach(() => {
    installMatchMedia();
    setTheme('rgb(1, 1, 1)');
  });

  afterEach(() => {
    Reflect.deleteProperty(view, 'matchMedia');
    root.removeAttribute('style');
  });

  async function renderBars() {
    const fake = provideFakeCharts();
    TestBed.configureTestingModule({ providers: fake.providers });
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.spec.set(spec);
    await settle(fixture);
    const element = fixture.nativeElement as HTMLElement;
    return { element, host: element.querySelector('app-chart-canvas') as HTMLElement, fake };
  }

  const text = (element: Element | null | undefined): string | undefined =>
    element?.textContent?.replace(/\s+/g, ' ').trim();

  it('mostra titolo e aria-label del grafico a barre (§9.7)', async () => {
    const { element } = await renderBars();

    expect(text(element.querySelector('.title'))).toBe('Mod con più problemi');
    expect(element.querySelector('canvas')?.getAttribute('aria-label')).toBe(
      'Mod con più problemi, per numero di messaggi: FS25_Crai2 118, FS25_EsempioMod 64',
    );
  });

  it('la legenda ha una riga per mod con nome, totale e i numeri per impatto', async () => {
    const { element } = await renderBars();

    const rows = Array.from(element.querySelectorAll('.row')).map((row) => ({
      // Nome e totale restano separati da uno spazio anche per chi legge il testo (non «FS25_Crai2118»)
      head: text(row.querySelector('.head')),
      name: text(row.querySelector('.name')),
      total: text(row.querySelector('.head .value')),
      parts: text(row.querySelector('.parts')),
    }));
    expect(rows).toEqual([
      {
        head: 'FS25_Crai2 118',
        name: 'FS25_Crai2',
        total: '118',
        parts: 'Alto 60 Medio 40 Basso 18',
      },
      {
        head: 'FS25_EsempioMod 64',
        name: 'FS25_EsempioMod',
        total: '64',
        parts: 'Alto 30 Medio 10 Basso 24',
      },
    ]);
    expect(element.querySelectorAll('.item')).toHaveLength(0);
  });

  it('ogni parte ha il colore del suo impatto, preso dalla variabile CSS', async () => {
    const { element } = await renderBars();

    const swatches = Array.from(
      element.querySelectorAll('.row')[0]?.querySelectorAll<HTMLElement>('.swatch') ?? [],
    );
    expect(swatches.map((swatch) => swatch.style.backgroundColor)).toEqual([
      'var(--impact-high)',
      'var(--impact-medium)',
      'var(--impact-low)',
    ]);
  });

  it('il riquadro è a tutta larghezza e alto una riga per barra', async () => {
    const { host } = await renderBars();

    expect(host.classList.contains('bar')).toBe(true);
    expect(host.style.getPropertyValue('--chart-rows')).toBe('2');
  });

  it('disegna un grafico a barre sul proprio canvas', async () => {
    const { element, fake } = await renderBars();

    expect(fake.charts).toHaveLength(1);
    expect(fake.charts[0]?.canvas).toBe(element.querySelector('canvas'));
    expect(fake.charts[0]?.configs[0]?.type).toBe('bar');
  });

  it('la ciambella non ha la classe delle barre', async () => {
    const { element } = await render();

    expect(element.querySelector('app-chart-canvas')?.classList.contains('bar')).toBe(false);
  });
});
