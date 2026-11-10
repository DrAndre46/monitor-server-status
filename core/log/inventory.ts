// Inventario delle mod dal log (T-19; R-30, R-32, D-70; 02-design.md §5.4).
// Funzione pura, senza I/O: dai messaggi del tokenizer ricava mod presenti, aggiunte, caricate e non aggiunte.
// Non legge il salvataggio: `inSavegame` e il confronto col feed spettano all'analisi (T-22).

import type { LogMessage } from './tokenize';

/** `Available mod: (Hash: H) (Version: V) NOME`: la versione può avere spazi (`1.0.0.0 [RC]`), il nome è l'ultimo token. */
const AVAILABLE_MOD = /^Available mod: \(Hash: ([0-9a-fA-F]+)\) \(Version: (.*?)\) (\S+)$/;
/** `Available dlc: (Hash: H) (Version: V) pdlc_NOME (Revision: R / Build: B)`. */
const AVAILABLE_DLC =
  /^Available dlc: \(Hash: ([0-9a-fA-F]+)\) \(Version: (.*?)\) (\S+)(?: \(Revision: [^)]*\))?$/;
/** `adding mod Titolo;versione;autore;NOME HASH`: il testo prima dell'hash si legge da destra (vedi `parseAdding`). */
const ADDING_MOD = /^adding mod (.+) ([0-9a-fA-F]{32})$/;
/** `Load mod: NOME`: esistono anche righe `Load mod: Screenshot Mode (v1.0.0.1) by …` che non sono mod. */
const LOAD_MOD = /^Load mod: (.+)$/;
/**
 * Messaggi con cui il server dice perché scarta una mod. Nei campioni c'è solo `Missing title` (V-5).
 * Il design prevede altri motivi con le regole `discards: true` di `rules.ts` (T-20): qui non si indovinano.
 */
const DISCARD_PATTERNS: readonly RegExp[] = [/^Error: Missing title in mod (\S+)/];

const DLC_PREFIX = 'pdlc_';

/** Mod o DLC elencata come presente dal server (`Available mod` / `Available dlc`). */
export interface AvailableEntry {
  name: string;
  hash: string;
  /** Com'è scritta nel log, spazi compresi (`1.0.0.0 [RC]`). */
  version: string;
  /** Riga nel testo del log, da 1. */
  line: number;
}

/** Mod o DLC che il server ha aggiunto alla partita (`adding mod`). */
export interface AddedEntry {
  name: string;
  title: string;
  author: string;
  version: string;
  hash: string;
  /** Nome con prefisso `pdlc_`: DLC di GIANTS (R-30). */
  isDlc: boolean;
  line: number;
}

/** Mod presente ma non aggiunta alla partita (R-32). */
export interface NotAddedEntry extends AvailableEntry {
  /**
   * `scartata`: il log dice perché (`reason`). `non-caricata`: il log non dice nulla; di norma è una mod nella cartella
   * ma non selezionata per la partita, quindi è una condizione normale e non un problema (R-32, D-70).
   */
  status: 'scartata' | 'non-caricata';
  /** Testo del messaggio di scarto com'è nel log, senza spiegarlo (lo fa `rules.ts`); `null` se non caricata. */
  reason: string | null;
  /** Riga del messaggio di scarto; `null` se non caricata. */
  reasonLine: number | null;
}

export interface InventoryCounts {
  /** `Available mod`, DLC esclusi (995 il 28/10). */
  present: number;
  /** `Available dlc` (11 il 28/10). */
  availableDlc: number;
  /** `adding mod`, DLC compresi (990 = 981 mod + 9 DLC). */
  added: number;
  addedMods: number;
  addedDlc: number;
  /** `Available mod` senza `adding mod` (14 = 2 scartate + 12 non caricate). */
  notAdded: number;
  discarded: number;
  notLoaded: number;
  /** `Load mod: NOME` con il nome nell'inventario (981 il 28/10, 23:54). */
  loaded: number;
  /** Mod attive: presenti + DLC aggiunti − non aggiunte (R-30; 995 + 9 − 14 = 990). */
  active: number;
}

export interface ModInventory {
  /** Nell'ordine del log. */
  present: AvailableEntry[];
  availableDlc: AvailableEntry[];
  added: AddedEntry[];
  /** Nell'ordine del log. */
  notAdded: NotAddedEntry[];
  /** Nomi di `Load mod:` che stanno nell'inventario, nell'ordine del log. */
  loaded: string[];
  counts: InventoryCounts;
}

/** Ciò che si legge dalle righe del log, prima di confrontare presenti e aggiunte. */
interface Collected {
  present: Map<string, AvailableEntry>;
  availableDlc: Map<string, AvailableEntry>;
  added: AddedEntry[];
  loadNames: string[];
  discards: Map<string, { reason: string; line: number }>;
}

/**
 * Costruisce l'inventario dai messaggi del tokenizer. Le righe che non hanno la forma attesa si ignorano.
 * Se una mod compare due volte in `Available mod` conta la prima.
 */
export function buildInventory(messages: readonly LogMessage[]): ModInventory {
  const { present, availableDlc, added, loadNames, discards } = collect(messages);
  const notAdded = findNotAdded(present, added, discards);
  // Conta solo chi sta nell'inventario: `Load mod: Screenshot Mode (v…) by …` non è una mod
  const loaded = loadNames.filter((name) => present.has(name));

  const addedDlc = added.filter((entry) => entry.isDlc).length;
  const discarded = notAdded.filter((entry) => entry.status === 'scartata').length;
  return {
    present: [...present.values()],
    availableDlc: [...availableDlc.values()],
    added,
    notAdded,
    loaded,
    counts: {
      present: present.size,
      availableDlc: availableDlc.size,
      added: added.length,
      addedMods: added.length - addedDlc,
      addedDlc,
      notAdded: notAdded.length,
      discarded,
      notLoaded: notAdded.length - discarded,
      loaded: loaded.length,
      active: present.size + addedDlc - notAdded.length,
    },
  };
}

function collect(messages: readonly LogMessage[]): Collected {
  const found: Collected = {
    present: new Map(),
    availableDlc: new Map(),
    added: [],
    loadNames: [],
    discards: new Map(),
  };
  for (const message of messages) {
    // Tutte queste righe stanno su una riga sola: ciò che segue sulle righe di continuazione non conta
    const text = firstLine(message.text);
    const mod = AVAILABLE_MOD.exec(text);
    const dlc = AVAILABLE_DLC.exec(text);
    const adding = ADDING_MOD.exec(text);
    const load = LOAD_MOD.exec(text);
    if (mod) keepFirst(found.present, availableEntry(mod, message.line));
    else if (dlc) keepFirst(found.availableDlc, availableEntry(dlc, message.line));
    else if (adding) {
      const entry = parseAdding(adding[1], adding[2], message.line);
      if (entry) found.added.push(entry);
    } else if (load) found.loadNames.push(load[1].trim());
    else noteDiscard(found.discards, text, message.line);
  }
  return found;
}

/** `Available mod` senza `adding mod`, nell'ordine del log: scartata se il log dice perché, altrimenti non caricata (R-32). */
function findNotAdded(
  present: ReadonlyMap<string, AvailableEntry>,
  added: readonly AddedEntry[],
  discards: ReadonlyMap<string, { reason: string; line: number }>,
): NotAddedEntry[] {
  const addedNames = new Set(added.map((entry) => entry.name));
  return [...present.values()]
    .filter((entry) => !addedNames.has(entry.name))
    .map((entry): NotAddedEntry => {
      const why = discards.get(entry.name);
      return why
        ? { ...entry, status: 'scartata', reason: why.reason, reasonLine: why.line }
        : { ...entry, status: 'non-caricata', reason: null, reasonLine: null };
    });
}

function firstLine(text: string): string {
  const end = text.indexOf('\n');
  return end === -1 ? text : text.slice(0, end);
}

function availableEntry(found: RegExpExecArray, line: number): AvailableEntry {
  return { hash: found[1], version: found[2], name: found[3], line };
}

function keepFirst(map: Map<string, AvailableEntry>, entry: AvailableEntry): void {
  if (!map.has(entry.name)) map.set(entry.name, entry);
}

/**
 * `before` è `Titolo;versione;autore;NOME`. Si legge da destra: un `;` dell'autore compare come spazio (§5.4),
 * quindi dopo il titolo i campi sono sempre tre. Senza almeno quattro campi la riga non si sa leggere e si scarta.
 */
function parseAdding(before: string, hash: string, line: number): AddedEntry | null {
  const fields = before.split(';');
  if (fields.length < 4) return null;
  const name = fields[fields.length - 1].trim();
  if (name === '') return null;
  return {
    name,
    title: fields.slice(0, -3).join(';').trim(),
    version: fields[fields.length - 3].trim(),
    author: fields[fields.length - 2].trim(),
    hash,
    isDlc: name.startsWith(DLC_PREFIX),
    line,
  };
}

/** Registra il primo messaggio di scarto di ogni mod; gli altri messaggi si ignorano. */
function noteDiscard(
  discards: Map<string, { reason: string; line: number }>,
  text: string,
  line: number,
): void {
  for (const pattern of DISCARD_PATTERNS) {
    const name: string | undefined = pattern.exec(text)?.[1];
    if (name !== undefined && !discards.has(name)) discards.set(name, { reason: text, line });
  }
}
