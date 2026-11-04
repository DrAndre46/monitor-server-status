import { describe, expect, it } from 'vitest';
import { buildSlotsChart } from './slots-chart';

describe('buildSlotsChart', () => {
  it('divide gli slot in occupati e liberi, con i colori delle variabili CSS', () => {
    expect(buildSlotsChart(5, 8)).toEqual({
      type: 'doughnut',
      title: 'Slot',
      ariaLabel: 'Slot occupati: 5 su 8',
      segments: [
        { label: 'Occupati', value: 5, color: '--accent' },
        { label: 'Liberi', value: 3, color: '--border' },
      ],
    });
  });

  it.each([
    [0, 8, 0, 8],
    [8, 8, 8, 0],
    [0, 0, 0, 0],
  ])('con %i slot occupati su %i: occupati %i, liberi %i', (used, total, busy, free) => {
    const values = buildSlotsChart(used, total).segments.map((segment) => segment.value);

    expect(values).toEqual([busy, free]);
  });

  it('se il feed riporta più giocatori che slot, i liberi restano a zero', () => {
    const chart = buildSlotsChart(9, 8);

    expect(chart.segments.map((segment) => segment.value)).toEqual([9, 0]);
    expect(chart.ariaLabel).toBe('Slot occupati: 9 su 8');
  });
});
