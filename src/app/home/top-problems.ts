import type { Impact, MessageGroup, RuleRef } from '../../../shared/api-types';

/** I problemi mostrati nel pannello Ultimo log (D-69). */
export const TOP_PROBLEMS_COUNT = 3;

/** Un gruppo di messaggi spiegato da una regola: l'unico tipo che può essere un «problema» da mostrare. */
export type Problem = MessageGroup & { readonly rule: RuleRef };

// Dal più grave: alto prima di medio prima di basso
const RANK: Readonly<Record<Impact, number>> = { alto: 0, medio: 1, basso: 2 };

function compare(a: Problem, b: Problem): number {
  return (
    RANK[a.rule.impact] - RANK[b.rule.impact] ||
    b.count - a.count ||
    a.rule.title.localeCompare(b.rule.title) ||
    (a.attribution.mod ?? '').localeCompare(b.attribution.mod ?? '')
  );
}

/**
 * I 3 «Problemi più frequenti» (D-69): tra i gruppi spiegati da una regola, quelli con l'impatto più alto
 * e, a parità, con più messaggi. I non classificati restano fuori: non hanno titolo né impatto.
 * A parità anche di conteggio decide il titolo e poi la mod, così l'ordine non cambia da un'analisi all'altra.
 */
export function topProblems(groups: readonly MessageGroup[]): Problem[] {
  return groups
    .filter((group): group is Problem => group.rule !== null)
    .sort(compare)
    .slice(0, TOP_PROBLEMS_COUNT);
}
