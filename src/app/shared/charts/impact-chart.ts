import type { Impact } from '../../../../shared/api-types';
import type { DoughnutSpec } from './chart-spec';
import { IMPACTS } from './impact';

/** Messaggi da spiegare, tutti gli impatti insieme: il numero al centro della ciambella (D-69). */
export function impactTotal(totals: Readonly<Record<Impact, number>>): number {
  return IMPACTS.reduce((sum, { impact }) => sum + totals[impact], 0);
}

/**
 * Ciambella «Messaggi per impatto» (02-design.md §9.7, D-69): alto, medio e basso da `LogAnalysis.totals`.
 * I «non classificati» non entrano: non hanno un impatto e hanno il loro posto nella pagina Log (T-24).
 */
export function buildImpactChart(totals: Readonly<Record<Impact, number>>): DoughnutSpec {
  const parts = IMPACTS.map(({ impact, label }) => `${label.toLowerCase()} ${totals[impact]}`);
  return {
    type: 'doughnut',
    title: 'Messaggi per impatto',
    ariaLabel: `Messaggi per impatto: ${parts.join(', ')}; in tutto ${impactTotal(totals)}`,
    segments: IMPACTS.map(({ impact, label, color }) => ({ label, value: totals[impact], color })),
  };
}
