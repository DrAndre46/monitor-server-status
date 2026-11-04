import type { DoughnutSpec } from './chart-spec';

/**
 * Anello degli slot del pannello Partita: occupati e liberi (R-12, 02-design.md §9.7, D-63).
 * I liberi non scendono sotto zero, anche se il feed dovesse riportare più giocatori che slot.
 */
export function buildSlotsChart(slotsUsed: number, slotsTotal: number): DoughnutSpec {
  const free = Math.max(0, slotsTotal - slotsUsed);
  return {
    type: 'doughnut',
    title: 'Slot',
    ariaLabel: `Slot occupati: ${slotsUsed} su ${slotsTotal}`,
    segments: [
      { label: 'Occupati', value: slotsUsed, color: '--accent' },
      // I liberi sono il «binario» neutro dell'anello, come lo sfondo della barra dell'avvio
      { label: 'Liberi', value: free, color: '--border' },
    ],
  };
}
