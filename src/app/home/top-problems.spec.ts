import { describe, expect, it } from 'vitest';
import type { Impact, MessageGroup } from '../../../shared/api-types';
import { UNKNOWN, group, rule } from '../core/analysis.testing';
import { TOP_PROBLEMS_COUNT, topProblems } from './top-problems';

function problem(
  title: string,
  impact: Impact,
  count: number,
  overrides: Partial<MessageGroup> = {},
): MessageGroup {
  return group({ rule: rule({ title, impact }), count, ...overrides });
}

const titles = (groups: readonly MessageGroup[]): string[] =>
  topProblems(groups).map((entry) => entry.rule.title);

describe('topProblems', () => {
  it('mette prima l’impatto più alto, anche con meno messaggi', () => {
    const groups = [
      problem('Basso molto frequente', 'basso', 900),
      problem('Medio', 'medio', 100),
      problem('Alto raro', 'alto', 2),
    ];

    expect(titles(groups)).toEqual(['Alto raro', 'Medio', 'Basso molto frequente']);
  });

  it('a parità di impatto vince chi ha più messaggi', () => {
    const groups = [
      problem('Poco', 'medio', 5),
      problem('Tanto', 'medio', 50),
      problem('Medio', 'medio', 20),
    ];

    expect(titles(groups)).toEqual(['Tanto', 'Medio', 'Poco']);
  });

  it('ne prende al massimo 3', () => {
    const groups = [
      problem('A', 'alto', 4),
      problem('B', 'alto', 3),
      problem('C', 'alto', 2),
      problem('D', 'alto', 1),
    ];

    expect(TOP_PROBLEMS_COUNT).toBe(3);
    expect(titles(groups)).toEqual(['A', 'B', 'C']);
  });

  it('lascia fuori i gruppi non classificati, anche se sono i più numerosi', () => {
    const groups = [group({ rule: null, count: 5000 }), problem('Spiegato', 'basso', 1)];

    expect(titles(groups)).toEqual(['Spiegato']);
  });

  it('a parità di impatto e conteggio l’ordine è stabile: prima il titolo, poi la mod', () => {
    const groups = [
      problem('Stesso', 'alto', 7, { attribution: UNKNOWN }),
      problem('Stesso', 'alto', 7, {
        attribution: { mod: 'FS25_Zeta', certainty: 'certa', method: 'percorso' },
      }),
      problem('Stesso', 'alto', 7, {
        attribution: { mod: 'FS25_Alfa', certainty: 'certa', method: 'percorso' },
      }),
      problem('Altro', 'alto', 7),
    ];

    const mods = topProblems(groups).map((entry) => entry.attribution.mod);
    expect(titles(groups)).toEqual(['Altro', 'Stesso', 'Stesso']);
    expect(mods.slice(1)).toEqual([null, 'FS25_Alfa']);
  });

  it('non cambia l’elenco ricevuto e senza gruppi dà un elenco vuoto', () => {
    const groups = [problem('B', 'basso', 1), problem('A', 'alto', 1)];
    topProblems(groups);

    expect(groups.map((entry) => entry.rule?.title)).toEqual(['B', 'A']);
    expect(topProblems([])).toEqual([]);
  });
});
