import type { ModReport } from '../../../../shared/api-types';
import type { BarSpec } from './chart-spec';
import { IMPACTS } from './impact';

/** Le mod mostrate nel pannello Ultimo log (D-69). */
export const TOP_MODS_COUNT = 3;

function total(report: ModReport): number {
  return IMPACTS.reduce((sum, { impact }) => sum + report.counts[impact], 0);
}

// Prima chi ha più messaggi ad alto impatto, poi medio, poi basso (R-31: «per impatto e poi per numero
// di messaggi»); a parità il nome, così l'ordine non cambia tra un'analisi e l'altra
function compare(a: ModReport, b: ModReport): number {
  for (const { impact } of IMPACTS) {
    const difference = b.counts[impact] - a.counts[impact];
    if (difference !== 0) return difference;
  }
  return a.name.localeCompare(b.name);
}

/** Le mod con più problemi, al massimo `TOP_MODS_COUNT`: quelle senza messaggi non sono problemi e restano fuori. */
export function topMods(reports: readonly ModReport[]): ModReport[] {
  // filter dà già una copia: sort non tocca l'elenco dell'analisi
  return reports
    .filter((report) => total(report) > 0)
    .sort(compare)
    .slice(0, TOP_MODS_COUNT);
}

/**
 * Barre «Mod con più problemi» (02-design.md §9.7, D-69): una barra impilata per impatto per ognuna delle
 * prime 3 mod di `LogAnalysis.mods.reports`. Senza mod con messaggi le righe sono vuote.
 */
export function buildTopModsChart(reports: readonly ModReport[]): BarSpec {
  const rows = topMods(reports).map((report) => ({
    label: report.name,
    values: IMPACTS.map(({ impact }) => report.counts[impact]),
  }));
  const summary = rows.map(
    (row) => `${row.label} ${row.values.reduce((sum, value) => sum + value, 0)}`,
  );
  return {
    type: 'bar',
    title: 'Mod con più problemi',
    ariaLabel:
      rows.length === 0
        ? 'Mod con più problemi: nessuna'
        : `Mod con più problemi, per numero di messaggi: ${summary.join(', ')}`,
    series: IMPACTS.map(({ label, color }) => ({ label, color })),
    rows,
  };
}
