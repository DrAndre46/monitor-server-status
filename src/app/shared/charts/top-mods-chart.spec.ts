import { describe, expect, it } from 'vitest';
import type { ModReport } from '../../../../shared/api-types';
import { report } from '../../core/analysis.testing';
import { TOP_MODS_COUNT, buildTopModsChart, topMods } from './top-mods-chart';

const names = (reports: readonly ModReport[]): string[] => reports.map((entry) => entry.name);

describe('topMods', () => {
  it('prende le prime 3 mod, quelle con più messaggi ad alto impatto', () => {
    const reports = [
      report('FS25_A', { alto: 1, medio: 50 }),
      report('FS25_B', { alto: 9 }),
      report('FS25_C', { alto: 5, basso: 1 }),
      report('FS25_D', { alto: 7 }),
    ];

    expect(TOP_MODS_COUNT).toBe(3);
    expect(names(topMods(reports))).toEqual(['FS25_B', 'FS25_D', 'FS25_C']);
  });

  it('a parità di impatto alto decide il medio, poi il basso, poi il nome', () => {
    const reports = [
      report('FS25_D', { alto: 2, medio: 1, basso: 5 }),
      report('FS25_C', { alto: 2, medio: 1, basso: 5 }),
      report('FS25_B', { alto: 2, medio: 3 }),
      report('FS25_A', { alto: 2, medio: 1, basso: 6 }),
    ];

    expect(names(topMods(reports))).toEqual(['FS25_B', 'FS25_A', 'FS25_C']);
  });

  it('lascia fuori le mod senza messaggi (scartate o non caricate senza problemi)', () => {
    const reports = [
      { ...report('FS25_Vuota'), status: 'non-caricata' as const },
      report('FS25_Con', { basso: 1 }),
    ];

    expect(names(topMods(reports))).toEqual(['FS25_Con']);
  });

  it('non cambia l’elenco ricevuto', () => {
    const reports = [report('FS25_B', { basso: 1 }), report('FS25_A', { alto: 1 })];
    topMods(reports);

    expect(names(reports)).toEqual(['FS25_B', 'FS25_A']);
  });

  it('con meno di 3 mod con messaggi ne mostra meno; senza nessuna, nessuna', () => {
    expect(topMods([report('FS25_A', { alto: 1 })])).toHaveLength(1);
    expect(topMods([])).toEqual([]);
  });
});

describe('buildTopModsChart', () => {
  const spec = buildTopModsChart([
    report('FS25_Crai2', { alto: 60, medio: 40, basso: 18 }),
    report('FS25_EsempioMod', { alto: 30, medio: 10, basso: 24 }),
  ]);

  it('è un grafico a barre con una serie per impatto, nei colori di impatto', () => {
    expect(spec.type).toBe('bar');
    expect(spec.title).toBe('Mod con più problemi');
    expect(spec.series).toEqual([
      { label: 'Alto', color: '--impact-high' },
      { label: 'Medio', color: '--impact-medium' },
      { label: 'Basso', color: '--impact-low' },
    ]);
  });

  it('ha una riga per mod con i conteggi nell’ordine delle serie, col nome tecnico', () => {
    expect(spec.rows).toEqual([
      { label: 'FS25_Crai2', values: [60, 40, 18] },
      { label: 'FS25_EsempioMod', values: [30, 10, 24] },
    ]);
  });

  it('l’aria-label elenca le mod con il totale dei messaggi', () => {
    expect(spec.ariaLabel).toBe(
      'Mod con più problemi, per numero di messaggi: FS25_Crai2 118, FS25_EsempioMod 64',
    );
  });

  it('senza mod con messaggi le righe sono vuote e l’aria-label lo dice', () => {
    const empty = buildTopModsChart([report('FS25_Vuota')]);

    expect(empty.rows).toEqual([]);
    expect(empty.ariaLabel).toBe('Mod con più problemi: nessuna');
  });
});
