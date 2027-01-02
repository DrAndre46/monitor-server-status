// Indizi di possibili conflitti fra mod (T-26; R-33, D-09, D-70; 02-design.md §5.5).
// Funzione pura, senza I/O: confronta inventario del log, messaggi attribuiti e salvataggio.
// Sono indizi, non certezze (P-09): ognuno ha il suo grado di affidabilità e un testo che dice cosa si è visto.
// Nei testi compaiono solo nomi di mod, mai righe del log: il log contiene i nomi dei giocatori (P-06).

import type { Attribution, ConflictHint, Confidence } from '../../shared/api-types';
import type { ParsedSavegame } from '../savegame/parse-savegame';
import { modsInStack } from './attribute';
import type { AddedEntry, AvailableEntry, ModInventory } from './inventory';
import type { LogMessage } from './tokenize';

export interface ConflictInput {
  /** I messaggi del tokenizer, rumore escluso: gli stessi dell'inventario. */
  messages: readonly LogMessage[];
  /** Un'attribuzione per messaggio, nello stesso ordine (`attributeMessages`). */
  attributions: readonly Attribution[];
  inventory: ModInventory;
  /** `null` se il salvataggio non è stato letto: gli indizi che lo richiedono non si calcolano. */
  savegame: ParsedSavegame | null;
}

type Kind = ConflictHint['kind'];

const FS22_PREFIX = 'FS22_';
/** `Specialization 'X' already exists for vehicle type 'MOD.tipo'`: la parte prima del punto è la mod. */
const SPECIALIZATION = /Specialization '([^']+)' already exists for vehicle type '([^']+)'/;
/** Nomi di specializzazioni mostrati nel dettaglio: oltre questo numero si dice solo quante sono. */
const MAX_LISTED = 5;

// Ordine di presentazione: prima gli indizi più affidabili, poi nell'ordine della tabella di §5.5
const CONFIDENCE_RANK: Readonly<Record<Confidence, number>> = { alta: 0, media: 1, bassa: 2 };
const KIND_RANK: Readonly<Record<Kind, number>> = {
  DUPLICATO: 0,
  FS22: 1,
  STACK_ALTRA_MOD: 2,
  RICHIESTA_ASSENTE: 3,
  NON_CARICATA_NEL_SALVATAGGIO: 4,
  SPECIALIZZAZIONE_DOPPIA: 5,
};

/**
 * Cerca i 6 tipi di indizio (R-33). Senza salvataggio mancano RICHIESTA_ASSENTE e NON_CARICATA_NEL_SALVATAGGIO.
 * Ordine: affidabilità (alta, media, bassa), poi tipo, poi nome della mod.
 */
export function findConflicts(input: ConflictInput): ConflictHint[] {
  const { messages, attributions, inventory, savegame } = input;
  const names = new Set(inventory.present.map((entry) => entry.name));
  const hints = [
    ...duplicateHints(inventory),
    ...fs22Hints(inventory),
    ...stackHints(messages, attributions, names),
    ...(savegame === null ? [] : requiredMissingHints(savegame, inventory)),
    ...(savegame === null ? [] : notLoadedHints(savegame, inventory)),
    ...doubleSpecializationHints(messages, names),
  ];
  return hints.sort(
    (a, b) =>
      CONFIDENCE_RANK[a.confidence] - CONFIDENCE_RANK[b.confidence] ||
      KIND_RANK[a.kind] - KIND_RANK[b.kind] ||
      a.mods.join('\n').localeCompare(b.mods.join('\n'), 'en'),
  );
}

// --- DUPLICATO ------------------------------------------------------------------------------------

/** Stesso hash con nomi diversi → alta; stesso titolo e autore con nomi diversi → media (§5.5). */
function duplicateHints(inventory: ModInventory): ConflictHint[] {
  const byHash = groupNames(inventory.present, (entry) => entry.hash.toLowerCase());
  const hints = [...byHash.values()].filter(isGroup).map((mods): ConflictHint => ({
    kind: 'DUPLICATO',
    mods,
    confidence: 'alta',
    detail: `Le mod ${quoted(mods)} hanno lo stesso file (stesso hash): sembrano la stessa mod installata più volte con nomi diversi.`,
  }));
  const hashOf = new Map(inventory.present.map((entry) => [entry.name, entry.hash.toLowerCase()]));
  const candidates = inventory.added.filter((entry) => !entry.isDlc && entry.title !== '');
  for (const mods of groupNames(candidates, titleAndAuthor).values()) {
    // Se tutte hanno già lo stesso hash, l'indizio alto sopra dice di più: non si ripete
    if (!isGroup(mods) || new Set(mods.map((mod) => hashOf.get(mod))).size === 1) continue;
    const title = candidates.find((entry) => entry.name === mods[0])?.title ?? '';
    hints.push({
      kind: 'DUPLICATO',
      mods,
      confidence: 'media',
      detail: `Le mod ${quoted(mods)} hanno lo stesso titolo («${title}») e lo stesso autore: possono essere la stessa mod o due versioni, e fare lo stesso lavoro due volte.`,
    });
  }
  return hints;
}

const titleAndAuthor = (entry: AddedEntry): string => `${entry.title}\n${entry.author}`;

/** I nomi delle mod raggruppati per chiave, ordinati e senza ripetizioni. */
function groupNames<T extends { name: string }>(
  entries: readonly T[],
  keyOf: (entry: T) => string,
): Map<string, string[]> {
  const groups = new Map<string, Set<string>>();
  for (const entry of entries) {
    const key = keyOf(entry);
    groups.set(key, (groups.get(key) ?? new Set<string>()).add(entry.name));
  }
  return new Map([...groups].map(([key, set]) => [key, [...set].sort(byName)]));
}

const isGroup = (mods: readonly string[]): boolean => mods.length > 1;

// --- FS22 -----------------------------------------------------------------------------------------

/** Nome che inizia con `FS22_` → media: è fatta per il gioco precedente. Una per mod. */
function fs22Hints(inventory: ModInventory): ConflictHint[] {
  const added = new Set(inventory.added.map((entry) => entry.name));
  return inventory.present
    .filter((entry) => entry.name.startsWith(FS22_PREFIX))
    .map((entry): ConflictHint => ({
      kind: 'FS22',
      mods: [entry.name],
      confidence: 'media',
      detail: `«${entry.name}» ha il prefisso FS22_: è probabilmente una mod di Farming Simulator 22 e in FS25 può non funzionare. Il server ${added.has(entry.name) ? "l'ha aggiunta" : "non l'ha aggiunta"} alla partita.`,
    }))
    .sort(byFirstMod);
}

// --- STACK_ALTRA_MOD ------------------------------------------------------------------------------

interface StackPair {
  /** La mod a cui è attribuito il messaggio, con un metodo certo. */
  owner: string;
  /** La mod che compare nel call stack. */
  other: string;
  count: number;
}

/**
 * Messaggio attribuito con certezza ad A (percorso, nome o tag) con nel call stack il codice di una mod B ≠ A → media.
 * Una per coppia (A, B). Il dettaglio dice in quanti stack compare B: una mod che passa da tutti i caricamenti
 * (nei campioni `FS25_Vehicle_Years`, D-75) è solo di passaggio, e l'indizio si legge con cautela.
 */
function stackHints(
  messages: readonly LogMessage[],
  attributions: readonly Attribution[],
  names: ReadonlySet<string>,
): ConflictHint[] {
  const pairs = new Map<string, StackPair>();
  const stacksWith = new Map<string, number>();
  messages.forEach((message, index) => {
    if (!isProblem(message) || message.stack.length === 0) return;
    const inStack = modsInStack(message.stack, names);
    for (const other of inStack) stacksWith.set(other, (stacksWith.get(other) ?? 0) + 1);
    const attribution = attributions[index];
    const owner = attribution?.certainty === 'certa' ? attribution.mod : null;
    if (owner === null) return;
    for (const other of inStack.filter((mod) => mod !== owner)) {
      const key = `${owner}\n${other}`;
      const pair = pairs.get(key) ?? { owner, other, count: 0 };
      pair.count += 1;
      pairs.set(key, pair);
    }
  });
  return [...pairs.values()].map(({ owner, other, count }): ConflictHint => ({
    kind: 'STACK_ALTRA_MOD',
    mods: [owner, other],
    confidence: 'media',
    detail: `${count} ${plural(count, 'messaggio attribuito', 'messaggi attribuiti')} a «${owner}» ${plural(count, 'ha', 'hanno')} nel call stack codice di «${other}», che compare nello stack di ${stacksWith.get(other) ?? 0} ${plural(stacksWith.get(other) ?? 0, 'messaggio', 'messaggi')} del log: può essere solo di passaggio.`,
  }));
}

// --- RICHIESTA_ASSENTE e NON_CARICATA_NEL_SALVATAGGIO (richiedono il salvataggio) -------------------

/**
 * Mod con `required="true"` nel salvataggio che il server non elenca (`Available mod` o `Available dlc`) → alta.
 * Senza nessuna riga `Available mod` il log non ha l'inventario (troncato o diverso): non si può dire.
 */
function requiredMissingHints(savegame: ParsedSavegame, inventory: ModInventory): ConflictHint[] {
  if (inventory.present.length === 0) return [];
  const listed = new Set(
    [...inventory.present, ...inventory.availableDlc].map((entry: AvailableEntry) => entry.name),
  );
  return savegame.mods
    .filter((mod) => mod.required && !listed.has(mod.name))
    .map((mod): ConflictHint => ({
      kind: 'RICHIESTA_ASSENTE',
      mods: [mod.name],
      confidence: 'alta',
      detail: `Il salvataggio richiede «${mod.name}», ma il server non la elenca fra le mod presenti: la partita potrebbe non funzionare.`,
    }))
    .sort(byFirstMod);
}

/** Mod nel salvataggio, presente sul server ma non aggiunta e senza motivo nel log → bassa (R-32, D-70). */
function notLoadedHints(savegame: ParsedSavegame, inventory: ModInventory): ConflictHint[] {
  const wanted = new Set(savegame.mods.map((mod) => mod.name));
  return inventory.notAdded
    .filter((entry) => entry.status === 'non-caricata' && wanted.has(entry.name))
    .map((entry): ConflictHint => ({
      kind: 'NON_CARICATA_NEL_SALVATAGGIO',
      mods: [entry.name],
      confidence: 'bassa',
      detail: `Il salvataggio elenca «${entry.name}» e il server la vede, ma non l'ha aggiunta alla partita e il log non dice perché: salvataggio e server non concordano su questa mod.`,
    }))
    .sort(byFirstMod);
}

// --- SPECIALIZZAZIONE_DOPPIA ----------------------------------------------------------------------

interface DoubleSpecialization {
  specializations: Set<string>;
  messages: number;
}

/** `Specialization 'X' already exists for vehicle type 'MOD.tipo'` → bassa. Una per mod, con le funzioni nel dettaglio. */
function doubleSpecializationHints(
  messages: readonly LogMessage[],
  names: ReadonlySet<string>,
): ConflictHint[] {
  const byMod = new Map<string, DoubleSpecialization>();
  for (const message of messages) {
    if (!isProblem(message)) continue;
    const found = SPECIALIZATION.exec(message.text);
    if (found === null) continue;
    const [, specialization = '', vehicleType = ''] = found;
    const [mod = ''] = vehicleType.split('.');
    // Senza una mod dell'inventario nel tipo di veicolo non c'è nessuno a cui attribuirlo
    if (!names.has(mod)) continue;
    const entry = byMod.get(mod) ?? { specializations: new Set<string>(), messages: 0 };
    entry.specializations.add(specialization);
    entry.messages += 1;
    byMod.set(mod, entry);
  }
  return [...byMod]
    .map(([mod, entry]): ConflictHint => ({
      kind: 'SPECIALIZZAZIONE_DOPPIA',
      mods: [mod],
      confidence: 'bassa',
      detail: `Nei veicoli di «${mod}» la stessa funzione è registrata più volte (${listed(entry.specializations)}; ${entry.messages} ${plural(entry.messages, 'messaggio', 'messaggi')}): può essere un difetto della mod o un'altra mod che aggiunge le stesse funzioni agli stessi veicoli.`,
    }))
    .sort(byFirstMod);
}

// --- Utilità ----------------------------------------------------------------------------------------

/** Error e Warning: i messaggi che l'analisi spiega (D-74). */
function isProblem(message: LogMessage): boolean {
  return message.level === 'error' || message.level === 'warning';
}

const byName = (a: string, b: string): number => a.localeCompare(b, 'en');

const byFirstMod = (a: ConflictHint, b: ConflictHint): number =>
  byName(a.mods[0] ?? '', b.mods[0] ?? '');

const plural = (count: number, one: string, many: string): string => (count === 1 ? one : many);

/** `«A»`, `«A» e «B»`, `«A», «B» e «C»`. */
function quoted(names: readonly string[]): string {
  const marked = names.map((name) => `«${name}»`);
  return marked.length < 2
    ? marked.join('')
    : `${marked.slice(0, -1).join(', ')} e ${marked[marked.length - 1]}`;
}

/** Fino a `MAX_LISTED` nomi, poi «e altre N». */
function listed(names: ReadonlySet<string>): string {
  const all = [...names].sort(byName);
  const shown = all.slice(0, MAX_LISTED).join(', ');
  return all.length > MAX_LISTED ? `${shown} e altre ${all.length - MAX_LISTED}` : shown;
}
