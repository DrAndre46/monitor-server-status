// Analisi completa del log (T-22, T-26; R-14, R-32, R-33, R-40…R-43, D-81; 02-design.md §5.1).
// Funzione pura, senza I/O: compone tokenizer, rumore, inventario, regole, attribuzione e indizi di conflitto e
// restituisce `LogAnalysis`. Il salvataggio lo legge e lo analizza chi chiama (`api/log/analyze.ts`): qui arriva già letto.
// Il log contiene i nomi dei giocatori (P-06): gli esempi sono solo messaggi, mai le righe di evento.

import type {
  Attribution,
  Impact,
  LogAnalysis,
  MessageGroup,
  ModReport,
  RuleRef,
} from '../../shared/api-types';
import { ATTRIBUTION_ORDER, UNATTRIBUTED, attributeMessages, noiseSource } from './attribute';
import type { ParsedSavegame } from '../savegame/parse-savegame';
import { findConflicts } from './conflicts';
import { buildInventory, type ModInventory } from './inventory';
import { filterNoise, normalizeNoiseText } from './noise';
import { classifyMessage, discardOf, type LogRule } from './rules';
import { createIsoConverter, fileNameTimestamp, type IsoConverter } from './timestamps';
import { tokenizeLog, type LogEvent, type LogMessage } from './tokenize';

/** Esempi conservati per gruppo: la risposta resta sotto qualche centinaio di KB (§5.1, passo 6). */
export const MAX_EXAMPLES = 3;

export interface AnalyzeInput {
  /** Testo del log, con fine riga LF o CRLF. */
  text: string;
  /** Nome del file, per esempio `log_2026-10-28_23-54-48.txt`: da qui l'ora di avvio. */
  fileName: string;
  /** Byte del testo del log, come li dà la pagina dei log. */
  sizeBytes: number;
  /** Fuso IANA dei timestamp del log: `SERVER_TIMEZONE` (V-13, D-71). */
  timeZone: string;
  /** Ora dell'analisi. */
  analyzedAt: Date;
  /**
   * Il salvataggio letto dal feed web (R-33), o `null` se non si è potuto leggere: allora `inSavegame` resta `null`,
   * mancano RICHIESTA_ASSENTE e NON_CARICATA_NEL_SALVATAGGIO e `savegameRead` è falso (P-09).
   */
  savegame: ParsedSavegame | null;
}

/** Messaggio da spiegare con la sua regola (o `null`: «Non classificati») e la sua attribuzione. */
interface Entry {
  message: LogMessage;
  rule: LogRule | null;
  attribution: Attribution;
}

type Counts = Record<Impact, number>;

const ENTERED_GAMEPLAY = /^Info: Entered Gameplay\b/;
const IMPACT_RANK: Readonly<Record<Impact, number>> = { alto: 0, medio: 1, basso: 2 };

/** Analizza il testo di un log e dice cosa c'è da sapere: totali, rumore, mod, gruppi di messaggi (R-40…R-43). */
export function analyzeLog(input: AnalyzeInput): LogAnalysis {
  const toIso = createIsoConverter(input.timeZone);
  const { messages, events } = tokenizeLog(input.text);
  const noise = filterNoise(messages);
  // Il rumore è escluso da tutto tranne che dalla ricerca della sua origine, che parte dal log intero (T-21)
  const inventory = buildInventory(noise.messages);
  const attributions = attributeMessages(noise.messages, inventory);
  const entries = explainable(noise.messages, attributions);
  return {
    analyzedAt: input.analyzedAt.toISOString(),
    file: { name: input.fileName, sizeBytes: input.sizeBytes },
    session: readSession(messages, events, input.fileName, toIso),
    totals: countTotals(entries),
    noise: noise.noise.map((group) => ({
      pattern: group.key,
      lines: group.count,
      probableSource: noiseSource(messages, inventory, group.firstLine),
    })),
    mods: {
      presentCount: inventory.counts.present,
      addedCount: inventory.counts.added,
      dlcCount: inventory.counts.addedDlc,
      reports: buildReports(inventory, entries, discardRules(noise.messages), input.savegame),
    },
    groups: buildGroups(entries, toIso),
    conflicts: findConflicts({
      messages: noise.messages,
      attributions,
      inventory,
      savegame: input.savegame,
    }),
    savegameRead: input.savegame !== null,
  };
}

// --- Messaggi da spiegare -----------------------------------------------------------------------

/**
 * I messaggi da spiegare, nell'ordine del log: quelli con una regola e gli Error e Warning senza regola, come fa
 * `classifyMessages` (D-74). `Info` e le righe senza livello che nessuna regola cerca non sono problemi.
 */
function explainable(
  messages: readonly LogMessage[],
  attributions: readonly Attribution[],
): Entry[] {
  const entries: Entry[] = [];
  messages.forEach((message, index) => {
    const rule = classifyMessage(message);
    if (rule === null && message.level !== 'error' && message.level !== 'warning') return;
    entries.push({ message, rule, attribution: attributions[index] ?? UNATTRIBUTED });
  });
  return entries;
}

function countTotals(entries: readonly Entry[]): LogAnalysis['totals'] {
  const totals = { alto: 0, medio: 0, basso: 0, unclassified: 0 };
  for (const { rule } of entries) {
    if (rule === null) totals.unclassified += 1;
    else totals[rule.impact] += 1;
  }
  return totals;
}

// --- Sessione -----------------------------------------------------------------------------------

function readSession(
  messages: readonly LogMessage[],
  events: readonly LogEvent[],
  fileName: string,
  toIso: IsoConverter,
): LogAnalysis['session'] {
  const entered = messages.find(
    (message) => message.level === 'info' && ENTERED_GAMEPLAY.test(message.text),
  );
  const lastSave = events.filter((event) => event.kind === 'saved').at(-1);
  return {
    startedAt: toIso(fileNameTimestamp(fileName)),
    enteredGameplayAt: toIso(entered?.timestamp ?? null),
    lastSaveAt: toIso(lastSave?.timestamp ?? null),
  };
}

// --- Gruppi di messaggi (§5.1, passo 6) ---------------------------------------------------------

/** Gruppo in costruzione: i timestamp restano quelli del log finché non si chiude (si convertono una volta sola). */
interface GroupDraft {
  rule: LogRule | null;
  level: string;
  attribution: Attribution;
  count: number;
  firstTimestamp: string | null;
  lastTimestamp: string | null;
  examples: MessageGroup['examples'];
}

const LEVEL_NAMES = { error: 'Error', warning: 'Warning', info: 'Info' } as const;
const QUALIFIER_NAMES = { performance: 'performance', path: 'percorso', other: 'altro' } as const;

/** `Error`, `Warning`, `Warning (percorso)`, `Warning (performance)`…; `Senza livello` per le righe che una regola cerca di proposito. */
function levelLabel(message: LogMessage): string {
  if (message.level === null) return 'Senza livello';
  const name = LEVEL_NAMES[message.level];
  return message.qualifier === null ? name : `${name} (${QUALIFIER_NAMES[message.qualifier]})`;
}

function firstLine(text: string): string {
  const end = text.indexOf('\n');
  return end === -1 ? text : text.slice(0, end);
}

/** Gruppo per (mod, regola, livello); senza regola il testo normalizzato distingue i tipi di messaggio (D-81). */
function groupKey(entry: Entry, level: string): string {
  const kind = entry.rule?.id ?? `testo:${normalizeNoiseText(firstLine(entry.message.text))}`;
  return JSON.stringify([entry.attribution.mod, kind, level]);
}

// Più alto è il posto nell'ordine di R-42, meno è affidabile il metodo; «Gioco / sconosciuta» non ha metodo
function unreliability(attribution: Attribution): number {
  return attribution.method === null ? -1 : ATTRIBUTION_ORDER.indexOf(attribution.method);
}

function addToGroup(groups: Map<string, GroupDraft>, entry: Entry): void {
  const level = levelLabel(entry.message);
  const key = groupKey(entry, level);
  const { message, attribution } = entry;
  const group = groups.get(key) ?? {
    rule: entry.rule,
    level,
    attribution,
    count: 0,
    firstTimestamp: null,
    lastTimestamp: null,
    examples: [],
  };
  groups.set(key, group);
  group.count += 1;
  // Mod uguale, metodi diversi: il gruppo dichiara il meno affidabile, per non mostrare «certa» ciò che non lo è (P-09)
  if (unreliability(attribution) > unreliability(group.attribution))
    group.attribution = attribution;
  // I messaggi arrivano nell'ordine del log: il primo timestamp è il più vecchio, l'ultimo il più recente
  if (message.timestamp !== null) {
    group.firstTimestamp ??= message.timestamp;
    group.lastTimestamp = message.timestamp;
  }
  addExample(group, message);
}

// Esempi diversi fra loro: i primi tre messaggi uguali non direbbero nulla di più di uno
function addExample(group: GroupDraft, message: LogMessage): void {
  if (group.examples.length >= MAX_EXAMPLES) return;
  const stack = message.stack.join('\n');
  const seen = group.examples.some(
    (example) => example.text === message.text && example.stack.join('\n') === stack,
  );
  if (!seen) group.examples.push({ text: message.text, stack: [...message.stack] });
}

function ruleRef({ id, title, explanation, action, impact }: LogRule): RuleRef {
  return { id, title, explanation, action, impact };
}

// Prima i gruppi con una regola, per impatto; «Non classificati» in fondo (R-41)
const groupRank = (group: MessageGroup): number =>
  group.rule === null ? 3 : IMPACT_RANK[group.rule.impact];

/** Gruppi ordinati per impatto e poi per numero di messaggi: T-23 e T-24 non devono riordinarli. */
function buildGroups(entries: readonly Entry[], toIso: IsoConverter): MessageGroup[] {
  const drafts = new Map<string, GroupDraft>();
  for (const entry of entries) addToGroup(drafts, entry);
  return [...drafts.values()]
    .map((draft): MessageGroup => ({
      rule: draft.rule === null ? null : ruleRef(draft.rule),
      level: draft.level,
      attribution: draft.attribution,
      count: draft.count,
      firstAt: toIso(draft.firstTimestamp),
      lastAt: toIso(draft.lastTimestamp),
      examples: draft.examples,
    }))
    .sort((a, b) => groupRank(a) - groupRank(b) || b.count - a.count);
}

// --- Mod (R-31, R-32) ---------------------------------------------------------------------------

/** La regola di scarto della prima riga che scarta ogni mod: la stessa che usa l'inventario (D-74). */
function discardRules(messages: readonly LogMessage[]): Map<string, LogRule> {
  const rules = new Map<string, LogRule>();
  for (const message of messages) {
    const discard = discardOf(message);
    if (discard !== null && !rules.has(discard.mod)) rules.set(discard.mod, discard.rule);
  }
  return rules;
}

/** Messaggi con una regola per mod e impatto. Quelli senza regola non hanno un impatto: restano nel totale `unclassified`. */
function countByMod(entries: readonly Entry[]): Map<string, Counts> {
  const byMod = new Map<string, Counts>();
  for (const { rule, attribution } of entries) {
    if (rule === null || attribution.mod === null) continue;
    const counts = byMod.get(attribution.mod) ?? { alto: 0, medio: 0, basso: 0 };
    counts[rule.impact] += 1;
    byMod.set(attribution.mod, counts);
  }
  return byMod;
}

/**
 * Le mod con messaggi, più tutte le scartate e le non caricate (anche senza messaggi). Le attive senza messaggi non
 * compaiono. Ordine: più messaggi ad alto impatto, poi medi, poi bassi (R-31), a parità per nome.
 */
function buildReports(
  inventory: ModInventory,
  entries: readonly Entry[],
  discards: ReadonlyMap<string, LogRule>,
  savegame: ParsedSavegame | null,
): ModReport[] {
  const byMod = countByMod(entries);
  // Con il salvataggio letto `inSavegame` è vero o falso per ogni mod, non solo per le non caricate; senza, `null` (§3.1)
  const inSavegame = savegame === null ? null : new Set(savegame.mods.map((mod) => mod.name));
  const notAdded = new Map(inventory.notAdded.map((entry) => [entry.name, entry.status] as const));
  const titles = new Map(inventory.added.map((entry) => [entry.name, entry.title] as const));
  const reports: ModReport[] = [];
  for (const entry of inventory.present) {
    const status = notAdded.get(entry.name) ?? 'attiva';
    const counts = byMod.get(entry.name);
    if (status === 'attiva' && counts === undefined) continue;
    reports.push({
      name: entry.name,
      title: titles.get(entry.name) ?? null,
      version: entry.version,
      status,
      discardReason: status === 'scartata' ? (discards.get(entry.name)?.title ?? null) : null,
      inSavegame: inSavegame === null ? null : inSavegame.has(entry.name),
      counts: counts ?? { alto: 0, medio: 0, basso: 0 },
    });
  }
  return reports.sort(
    (a, b) =>
      b.counts.alto - a.counts.alto ||
      b.counts.medio - a.counts.medio ||
      b.counts.basso - a.counts.basso ||
      a.name.localeCompare(b.name, 'en'),
  );
}
