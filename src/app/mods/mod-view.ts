import type {
  Confidence,
  ConflictHint,
  Impact,
  LogAnalysis,
  ModReport,
} from '../../../shared/api-types';
import { IMPACTS } from '../shared/charts/impact';
import { normalizeSearch } from '../shared/format';

/**
 * Logica pura della pagina Mod (T-27, R-31, R-32, R-33): prepara le righe delle tre liste dall'analisi del log.
 * Sta fuori dai componenti, come `log-view.ts`, così si prova senza disegnare nulla.
 */

/** Cosa dire quando il salvataggio non si è letto (`savegameRead` falso, D-84): non è un guasto del sito (P-09). */
export const SAVEGAME_NOT_READ =
  'Il salvataggio non è stato letto in questa analisi, quindi non so se richiede queste mod. ' +
  'Non è un errore del sito: il server di gioco non ha dato il salvataggio in tempo, o la risposta non era leggibile. ' +
  'Rifai l’analisi più tardi.';

/** Come sopra, per i conflitti: dice anche cosa manca, così «nessun indizio» non passa per «nessun problema». */
export const SAVEGAME_NOT_READ_CONFLICTS =
  'Il salvataggio non è stato letto in questa analisi, quindi due tipi di indizio non si sono potuti cercare: ' +
  '«mod richiesta ma assente» e «nel salvataggio ma non caricata». ' +
  'Non è un errore del sito: il server di gioco non ha dato il salvataggio in tempo, o la risposta non era leggibile. ' +
  'Rifai l’analisi più tardi.';

/** Un conteggio per impatto, con il colore pronto per il CSS (mai scritto a mano, §9.5). */
export interface ImpactChip {
  readonly label: string;
  readonly count: number;
  /** `var(--impact-…)`. */
  readonly color: string;
}

/** Una mod con messaggi (R-31). */
export interface IssueRow {
  readonly name: string;
  readonly title: string | null;
  /** «Scartata» o «Non caricata»; `null` per una mod attiva. */
  readonly statusLabel: string | null;
  /** Solo gli impatti con almeno un messaggio, dal più grave. */
  readonly chips: readonly ImpactChip[];
  /** Gli stessi impatti, per il filtro. */
  readonly impacts: readonly Impact[];
  /** Titolo e nome tecnico già normalizzati: la ricerca non li ricalcola a ogni tasto. */
  readonly searchText: string;
}

/** Una mod che il server non ha aggiunto alla partita (R-32). */
export interface NotAddedRow {
  readonly name: string;
  readonly version: string | null;
  /** Il motivo dello scarto, dal log; `null` per le non caricate. */
  readonly reason: string | null;
  /** `true` = il salvataggio ha la mod ma il server non la usa; `null` = salvataggio non letto. */
  readonly inSavegame: boolean | null;
  /** Il Log ha messaggi per questa mod: solo allora il link al Log filtrato ha senso. */
  readonly hasLog: boolean;
  /** Titolo e nome tecnico già normalizzati, per la ricerca. */
  readonly searchText: string;
}

/** Una mod di un indizio di conflitto. */
export interface ConflictMod {
  readonly name: string;
  readonly hasLog: boolean;
}

/** Un indizio di conflitto (R-33), con tipo e affidabilità in italiano. */
export interface ConflictRow {
  readonly kind: string;
  readonly confidence: Confidence;
  readonly detail: string;
  readonly mods: readonly ConflictMod[];
  /** Titoli e nomi tecnici delle mod dell'indizio già normalizzati, per la ricerca. */
  readonly searchText: string;
}

const STATUS_LABEL: Readonly<Record<ModReport['status'], string | null>> = {
  attiva: null,
  scartata: 'Scartata',
  'non-caricata': 'Non caricata',
};

const KIND_LABEL: Readonly<Record<ConflictHint['kind'], string>> = {
  DUPLICATO: 'Mod presente più volte',
  FS22: 'Mod per FS22',
  STACK_ALTRA_MOD: 'Errore nel codice di un’altra mod',
  RICHIESTA_ASSENTE: 'Mod richiesta ma assente',
  NON_CARICATA_NEL_SALVATAGGIO: 'Nel salvataggio ma non caricata',
  SPECIALIZZAZIONE_DOPPIA: 'Funzione registrata due volte',
};

// Dalla più affidabile (R-33, D-84)
const CONFIDENCE_RANK: Readonly<Record<Confidence, number>> = { alta: 0, media: 1, bassa: 2 };

// Un titolo che manca non si cerca: resta il nome tecnico
function searchTextOf(parts: readonly (string | null)[]): string {
  return normalizeSearch(parts.filter((part) => part !== null).join('\n'));
}

/** Le righe che corrispondono alla ricerca (D-99); una ricerca vuota o di soli spazi le tiene tutte. */
export function searchRows<T extends { readonly searchText: string }>(
  rows: readonly T[],
  query: string,
): readonly T[] {
  const text = normalizeSearch(query.trim());
  return text === '' ? rows : rows.filter((row) => row.searchText.includes(text));
}

/** Filtro «Impatto» di «Mod con problemi» (D-99): «tutte» o le mod con almeno un messaggio di quell'impatto. */
export type IssueImpactFilter = 'tutte' | Impact;

export function issuesWithImpact(
  rows: readonly IssueRow[],
  impact: IssueImpactFilter,
): readonly IssueRow[] {
  return impact === 'tutte' ? rows : rows.filter((row) => row.impacts.includes(impact));
}

function total(counts: Readonly<Record<Impact, number>>): number {
  return counts.alto + counts.medio + counts.basso;
}

// Più messaggi alti, poi medi, poi bassi, poi il nome (R-31, D-82): come le barre della Home e la pagina Log
function compareByImpact(a: ModReport, b: ModReport): number {
  return (
    b.counts.alto - a.counts.alto ||
    b.counts.medio - a.counts.medio ||
    b.counts.basso - a.counts.basso ||
    a.name.localeCompare(b.name, 'en')
  );
}

/** Le mod che hanno messaggi nel Log: solo per queste il link a `/log?mod=NOME` mostra qualcosa (D-83). */
export function modsWithMessages(analysis: LogAnalysis): ReadonlySet<string> {
  const names = new Set<string>();
  for (const { attribution } of analysis.groups) {
    if (attribution.mod !== null) names.add(attribution.mod);
  }
  return names;
}

/**
 * Le mod con errori o avvisi (R-31): anche quelle con soli avvisi a basso impatto (D-10) e anche le scartate o non
 * caricate che hanno messaggi, con il loro stato accanto. Le mod senza messaggi non sono problemi.
 */
export function issueRows(analysis: LogAnalysis): IssueRow[] {
  return analysis.mods.reports
    .filter((report) => total(report.counts) > 0)
    .sort(compareByImpact)
    .map((report) => ({
      name: report.name,
      title: report.title,
      statusLabel: STATUS_LABEL[report.status],
      chips: IMPACTS.filter(({ impact }) => report.counts[impact] > 0).map(
        ({ impact, label, color }) => ({
          label,
          count: report.counts[impact],
          color: `var(${color})`,
        }),
      ),
      impacts: IMPACTS.filter(({ impact }) => report.counts[impact] > 0).map(
        ({ impact }) => impact,
      ),
      searchText: searchTextOf([report.title, report.name]),
    }));
}

/**
 * Le mod scartate (con motivo) o non caricate (senza), R-32. Per prime quelle che il salvataggio ha ma il server non
 * usa: sono l'anomalia da segnalare; poi per nome.
 */
export function notAddedRows(
  analysis: LogAnalysis,
  status: 'scartata' | 'non-caricata',
): NotAddedRow[] {
  const withMessages = modsWithMessages(analysis);
  const flagged = (report: ModReport): number => (report.inSavegame === true ? 0 : 1);
  return analysis.mods.reports
    .filter((report) => report.status === status)
    .sort((a, b) => flagged(a) - flagged(b) || a.name.localeCompare(b.name, 'en'))
    .map((report) => ({
      name: report.name,
      version: report.version,
      reason: report.discardReason,
      inSavegame: report.inSavegame,
      hasLog: withMessages.has(report.name),
      searchText: searchTextOf([report.title, report.name]),
    }));
}

/** Gli indizi dalla più alla meno affidabile; a pari grado resta l'ordine dell'API (tipo, poi nome, §5.5). */
export function conflictRows(analysis: LogAnalysis): ConflictRow[] {
  const withMessages = modsWithMessages(analysis);
  const titles = new Map(analysis.mods.reports.map((report) => [report.name, report.title]));
  return [...analysis.conflicts]
    .sort((a, b) => CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence])
    .map((hint) => ({
      kind: KIND_LABEL[hint.kind],
      confidence: hint.confidence,
      detail: hint.detail,
      mods: hint.mods.map((name) => ({ name, hasLog: withMessages.has(name) })),
      searchText: searchTextOf(hint.mods.flatMap((name) => [titles.get(name) ?? null, name])),
    }));
}

/** Singolare o plurale secondo il numero: «1 scartata», «2 scartate». */
export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}
