import type { AttributionMethod, Impact, MessageGroup } from '../../../shared/api-types';
import { normalizeSearch } from '../shared/format';

/** Nome della mod quando nessun metodo di attribuzione la trova (R-42, D-75). Nell'indirizzo si scrive così (D-83). */
export const UNKNOWN_MOD = 'Gioco / sconosciuta';

/** Voci del filtro Impatto: i tre impatti, più i messaggi senza regola (D-83). */
export type ImpactFilter = 'tutti' | Impact | 'non-classificati';

/** Stato dei filtri della pagina Log (R-43). `null` = nessun filtro; `mod` è il nome tecnico o `UNKNOWN_MOD`. */
export interface LogFilterState {
  readonly mod: string | null;
  readonly impact: ImpactFilter;
  readonly level: string | null;
  readonly query: string;
}

export const NO_FILTERS: LogFilterState = { mod: null, impact: 'tutti', level: null, query: '' };

/** Messaggi per impatto; `unclassified` sono quelli senza regola, che non hanno un impatto. */
export type MessageCounts = Record<Impact, number> & { unclassified: number };

/** Un gruppo dell'analisi, pronto per i filtri: la ricerca non ricalcola il testo a ogni tasto. */
export interface LogEntry {
  /** Chiave unica nella pagina (per `track`); non esce mai dal browser. */
  readonly key: string;
  readonly group: MessageGroup;
  readonly mod: string;
  /** Titolo della regola; per un messaggio non classificato, la prima riga del primo esempio. */
  readonly title: string;
  /** `null` = non classificato. */
  readonly impact: Impact | null;
  readonly searchText: string;
}

/** Le mod con messaggi nella pagina: una sezione ciascuna, con i gruppi che passano i filtri. */
export interface LogModView {
  readonly mod: string;
  readonly entries: readonly LogEntry[];
  readonly counts: MessageCounts;
  /** Messaggi di tutti i gruppi della sezione. */
  readonly messages: number;
}

/** Una mod del menu dei filtri, con i suoi messaggi nell'intera analisi. */
export interface ModOption {
  readonly name: string;
  readonly messages: number;
}

const UNCLASSIFIED_TITLE = 'Messaggio non classificato';

function firstLine(text: string): string {
  const end = text.indexOf('\n');
  return (end === -1 ? text : text.slice(0, end)).trim();
}

function titleOf(group: MessageGroup): string {
  if (group.rule !== null) return group.rule.title;
  const line = firstLine(group.examples[0]?.text ?? '');
  return line === '' ? UNCLASSIFIED_TITLE : line;
}

// Tutto ciò che la ricerca può trovare (D-83): titolo e spiegazione, mod, testo e stack degli esempi.
// Gli esempi sono al più 3 per gruppo: gli altri messaggi del gruppo non si possono cercare.
function searchTextOf(group: MessageGroup, mod: string, title: string): string {
  const examples = group.examples.map((example) => `${example.text}\n${example.stack.join('\n')}`);
  return normalizeSearch([title, group.rule?.explanation ?? '', mod, ...examples].join('\n'));
}

/** Prepara i gruppi dell'analisi per i filtri, nell'ordine dell'API (impatto e conteggio, `analyze.ts`). */
export function buildLogIndex(groups: readonly MessageGroup[]): LogEntry[] {
  return groups.map((group, index) => {
    const mod = group.attribution.mod ?? UNKNOWN_MOD;
    const title = titleOf(group);
    return {
      key: `${index}`,
      group,
      mod,
      title,
      impact: group.rule?.impact ?? null,
      searchText: searchTextOf(group, mod, title),
    };
  });
}

function emptyCounts(): MessageCounts {
  return { alto: 0, medio: 0, basso: 0, unclassified: 0 };
}

function addTo(counts: MessageCounts, entry: LogEntry): void {
  if (entry.impact === null) counts.unclassified += entry.group.count;
  else counts[entry.impact] += entry.group.count;
}

/** Messaggi per impatto dei gruppi dati. */
export function countMessages(entries: readonly LogEntry[]): MessageCounts {
  const counts = emptyCounts();
  for (const entry of entries) addTo(counts, entry);
  return counts;
}

function matchesImpact(entry: LogEntry, impact: ImpactFilter): boolean {
  if (impact === 'tutti') return true;
  return impact === 'non-classificati' ? entry.impact === null : entry.impact === impact;
}

/** Il gruppo passa tutti i filtri insieme (R-43). */
export function matchesFilters(entry: LogEntry, filters: LogFilterState): boolean {
  const query = normalizeSearch(filters.query.trim());
  return (
    (filters.mod === null || entry.mod === filters.mod) &&
    matchesImpact(entry, filters.impact) &&
    (filters.level === null || entry.group.level === filters.level) &&
    (query === '' || entry.searchText.includes(query))
  );
}

/**
 * I numeri dei pulsanti del filtro Impatto (D-99): contano i gruppi che passano ricerca, mod e livello.
 * L'impatto scelto non si applica, altrimenti gli altri pulsanti mostrerebbero sempre 0.
 */
export function countByImpact(
  entries: readonly LogEntry[],
  filters: LogFilterState,
): MessageCounts {
  const anyImpact: LogFilterState = { ...filters, impact: 'tutti' };
  return countMessages(entries.filter((entry) => matchesFilters(entry, anyImpact)));
}

// Come R-31 e le barre della Home (D-82): più messaggi alti, poi medi, poi bassi, poi il nome
function compareMods(a: LogModView, b: LogModView): number {
  return (
    b.counts.alto - a.counts.alto ||
    b.counts.medio - a.counts.medio ||
    b.counts.basso - a.counts.basso ||
    a.mod.localeCompare(b.mod)
  );
}

/**
 * Le sezioni della pagina (R-43, D-83): i gruppi che passano i filtri, uniti per mod e ordinati come R-31.
 * Dentro ogni mod i gruppi restano nell'ordine dell'API (impatto, poi conteggio): non si riordinano.
 */
export function buildLogView(entries: readonly LogEntry[], filters: LogFilterState): LogModView[] {
  const byMod = new Map<string, LogEntry[]>();
  for (const entry of entries) {
    if (!matchesFilters(entry, filters)) continue;
    const list = byMod.get(entry.mod);
    if (list === undefined) byMod.set(entry.mod, [entry]);
    else list.push(entry);
  }
  return [...byMod.entries()]
    .map(([mod, list]): LogModView => {
      const counts = countMessages(list);
      const messages = counts.alto + counts.medio + counts.basso + counts.unclassified;
      return { mod, entries: list, counts, messages };
    })
    .sort(compareMods);
}

/**
 * Le mod del menu (D-100): quelle con messaggi che passano ricerca, impatto e livello, con il loro numero
 * e nell'ordine delle sezioni. La mod scelta non filtra il menu; se non ha messaggi, anche quando arriva
 * da `?mod=`, compare lo stesso con 0: il menu non deve mostrare «Tutte le mod» mentre il filtro è attivo.
 */
export function modOptions(entries: readonly LogEntry[], filters: LogFilterState): ModOption[] {
  const options = buildLogView(entries, { ...filters, mod: null }).map(({ mod, messages }) => ({
    name: mod,
    messages,
  }));
  const selected = filters.mod;
  if (selected !== null && !options.some((option) => option.name === selected)) {
    options.push({ name: selected, messages: 0 });
  }
  return options;
}

/** I livelli presenti nei gruppi (`Error`, `Warning (percorso)`, …), in ordine alfabetico. */
export function levelOptions(entries: readonly LogEntry[]): string[] {
  return [...new Set(entries.map((entry) => entry.group.level))].sort((a, b) => a.localeCompare(b));
}

/** Come si è arrivati alla mod di un gruppo, in parole (R-42, P-09). */
const METHOD_TEXT: Readonly<Record<AttributionMethod, string>> = {
  percorso: 'dal percorso del file nel messaggio',
  citazione: 'dal nome della mod citato nel messaggio',
  tag: 'dal tag della mod nel messaggio',
  'load-mod': 'dalla riga «Load mod» che precede il messaggio',
  vicinanza: 'da una riga vicina con lo stesso orario',
  stack: 'dal call stack',
};

/** «certa, dal percorso del file nel messaggio» o «Nessuna mod trovata nel messaggio» (R-42). */
export function describeAttribution(group: MessageGroup): string {
  const { certainty, method } = group.attribution;
  if (certainty === null || method === null) return 'Nessuna mod trovata nel messaggio';
  return `${certainty}, ${METHOD_TEXT[method]}`;
}

/** Il filtro è diverso da «nessun filtro»: serve a mostrare «Azzera i filtri». */
export function hasActiveFilters(filters: LogFilterState): boolean {
  return (
    filters.mod !== null ||
    filters.impact !== 'tutti' ||
    filters.level !== null ||
    filters.query.trim() !== ''
  );
}
