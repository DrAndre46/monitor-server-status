import { describe, expect, it } from 'vitest';
import { buildImpactChart, impactTotal } from './impact-chart';

const TOTALS = { alto: 212, medio: 148, basso: 390 };

describe('buildImpactChart', () => {
  it('è una ciambella con alto, medio e basso, ognuno con il suo colore di impatto', () => {
    const spec = buildImpactChart(TOTALS);

    expect(spec.type).toBe('doughnut');
    expect(spec.title).toBe('Messaggi per impatto');
    expect(spec.segments).toEqual([
      { label: 'Alto', value: 212, color: '--impact-high' },
      { label: 'Medio', value: 148, color: '--impact-medium' },
      { label: 'Basso', value: 390, color: '--impact-low' },
    ]);
  });

  it('non mette nel grafico i messaggi non classificati', () => {
    // Come arrivano da LogAnalysis.totals: i tre impatti più i non classificati
    const totals = { ...TOTALS, unclassified: 99 };
    const spec = buildImpactChart(totals);

    expect(spec.segments.map((segment) => segment.label)).toEqual(['Alto', 'Medio', 'Basso']);
    expect(spec.ariaLabel).not.toContain('99');
  });

  it('l’aria-label riassume i numeri e il totale, per chi non vede il grafico (§9.7)', () => {
    expect(buildImpactChart(TOTALS).ariaLabel).toBe(
      'Messaggi per impatto: alto 212, medio 148, basso 390; in tutto 750',
    );
  });

  it('con zero messaggi il grafico ha tre valori a zero e totale 0', () => {
    const spec = buildImpactChart({ alto: 0, medio: 0, basso: 0 });

    expect(spec.segments.map((segment) => segment.value)).toEqual([0, 0, 0]);
    expect(impactTotal({ alto: 0, medio: 0, basso: 0 })).toBe(0);
  });
});

describe('impactTotal', () => {
  it('somma alto, medio e basso: il numero al centro della ciambella', () => {
    expect(impactTotal(TOTALS)).toBe(750);
  });
});
