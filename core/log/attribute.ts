// Attribuzione dei messaggi del log a una mod (T-21; R-42, D-75; 02-design.md §5.2).
// Funzione pura, senza I/O: per ogni messaggio del tokenizer dice di quale mod è, con quale metodo e quanto è sicuro.
// Qui sta anche la probabile origine del rumore (§5.1, passo 3), lasciata da T-18. Non aggrega (T-22).

import type { Attribution, AttributionMethod } from '../../shared/api-types';
import type { ModInventory } from './inventory';
import type { LogMessage } from './tokenize';

/** I metodi nell'ordine di R-42: vince il primo che trova una mod. */
export const ATTRIBUTION_ORDER: readonly AttributionMethod[] = [
  'percorso',
  'citazione',
  'tag',
  'load-mod',
  'vicinanza',
  'stack',
];

/**
 * La mod che ogni metodo trova per un messaggio, guardando un metodo alla volta; `null` se non ne trova.
 * Serve a confrontare i metodi fra loro (test sui log, P-09) e all'indizio STACK_ALTRA_MOD (§5.5).
 */
export type AttributionClues = Record<AttributionMethod, string | null>;

type CertainMethod = 'percorso' | 'citazione' | 'tag';
type CertainClues = Pick<AttributionClues, CertainMethod>;

/** Nessun metodo ha trovato una mod: «Gioco / sconosciuta». */
export const UNATTRIBUTED: Attribution = { mod: null, certainty: null, method: null };

/** Ciò che serve ai metodi, calcolato una volta per log. */
interface Context {
  /** Nomi di `Available mod`: solo questi valgono, così una parola qualsiasi non diventa una mod (§5.2). */
  names: ReadonlySet<string>;
  /** Tag normalizzato → nome della mod; `null` se due nomi danno lo stesso tag. */
  tags: ReadonlyMap<string, string | null>;
}

// R-42: i metodi 1–3 sono «certi», i 4–6 «probabili»
const CERTAINTY: Record<AttributionMethod, 'certa' | 'probabile'> = {
  percorso: 'certa',
  citazione: 'certa',
  tag: 'certa',
  'load-mod': 'probabile',
  vicinanza: 'probabile',
  stack: 'probabile',
};

// Nei campioni `Z://home//profile//FS25-Profile/mods/NOME/…`: le barre doppie stanno solo prima di `mods`
const MOD_PATH = /\/mods\/([^/]+)\//g;
// Nei campioni i nomi delle mod hanno solo lettere, cifre e `_`: così `'NOME.tipo'` dà la parola `NOME`
const WORD = /[A-Za-z0-9_]+/g;
const LOAD_MOD = /^Load mod: (.+)$/;
const LOAD_DLC = /^Load dlc: /;
// Righe che elencano le mod in blocco: citano una mod, ma non dicono chi sta scrivendo nel log (D-75)
const INVENTORY_LINE = /^(?:Available (?:mod|dlc): |adding mod |Load (?:mod|dlc): )/;
const TAG_PREFIX = /^fs25_/;

/**
 * Attribuisce ogni messaggio a una mod, nell'ordine di R-42: percorso, citazione e tag (certi), poi
 * load-mod, vicinanza e stack (probabili). Se nessun metodo trova una mod, «Gioco / sconosciuta».
 * Il risultato ha un elemento per messaggio, nello stesso ordine.
 */
export function attributeMessages(
  messages: readonly LogMessage[],
  inventory: ModInventory,
): Attribution[] {
  return findClues(messages, inventory).map(firstClue);
}

/** Per ogni messaggio, la mod che trova ciascuno dei 6 metodi (§5.2). Un elemento per messaggio, nello stesso ordine. */
export function findClues(
  messages: readonly LogMessage[],
  inventory: ModInventory,
): AttributionClues[] {
  const context = contextOf(inventory);
  const certain = messages.map((message) => certainClues(message, context));
  const loading = loadingMods(messages, context.names);
  const stamps = messages.map((message) => millisecondsOf(message.timestamp));
  // La vicinanza guarda solo i vicini attribuiti con i metodi 1–3, senza le righe d'inventario (D-75)
  const neighbours = certain.map((clues, index) =>
    INVENTORY_LINE.test(headLine(messages[index]?.text ?? '')) ? null : firstCertain(clues),
  );
  const byMs = countByMillisecond(neighbours, stamps);
  return certain.map((clues, index) => ({
    ...clues,
    'load-mod': loading[index] ?? null,
    vicinanza: nearbyMod(stamps[index] ?? null, neighbours[index] ?? null, byMs),
    stack: stackMod(messages[index]?.stack ?? [], context.names),
  }));
}

/**
 * Probabile origine di un gruppo di rumore (§5.1, passo 3): la mod della riga `Load mod:` o del messaggio attribuito
 * con i metodi 1–3 più vicina, per numero di riga, a `firstLine` (`RepeatedLine.firstLine` di `noise.ts`).
 * A pari distanza vince quella che precede (una mod scrive nel log dopo essere stata caricata). `null` se non c'è.
 */
export function noiseSource(
  messages: readonly LogMessage[],
  inventory: ModInventory,
  firstLine: number,
): string | null {
  const context = contextOf(inventory);
  let best: { mod: string; distance: number } | null = null;
  for (const message of messages) {
    const mod = sourceCandidate(message, context);
    const distance = Math.abs(message.line - firstLine);
    // `<` e non `<=`: i messaggi sono nell'ordine del log, quindi a pari distanza resta quello che precede
    if (mod !== null && (best === null || distance < best.distance)) best = { mod, distance };
  }
  return best?.mod ?? null;
}

function firstClue(clues: AttributionClues): Attribution {
  for (const method of ATTRIBUTION_ORDER) {
    const mod = clues[method];
    if (mod !== null) return { mod, certainty: CERTAINTY[method], method };
  }
  return UNATTRIBUTED;
}

function contextOf(inventory: ModInventory): Context {
  const names = new Set(inventory.present.map((entry) => entry.name));
  const tags = new Map<string, string | null>();
  for (const name of names) {
    const key = tagKey(name);
    // Due mod con lo stesso tag (es. `FS25_Foo` e `foo`): il tag da solo non sa sceglierne una (§5.2)
    tags.set(key, tags.has(key) ? null : name);
  }
  return { names, tags };
}

/** Metodi 1–3: ciò che il messaggio stesso dice della mod. */
function certainClues(message: LogMessage, context: Context): CertainClues {
  return {
    percorso: pathMod(message.text, context.names),
    citazione: citedMod(message.text, context.names),
    tag: tagMod(message.tag, context.tags),
  };
}

function firstCertain(clues: CertainClues): string | null {
  return clues.percorso ?? clues.citazione ?? clues.tag;
}

/** Metodo 1, e metodo 6 su una voce di stack: il primo `/mods/NOME/` con un nome valido. */
function pathMod(text: string, names: ReadonlySet<string>): string | null {
  for (const match of text.matchAll(MOD_PATH)) {
    const name = match[1];
    if (name !== undefined && names.has(name)) return name;
  }
  return null;
}

/** Metodo 2: il primo nome valido scritto come parola intera (`'NOME.tipo'`, `in mod "NOME"`, `mod NOME`). */
function citedMod(text: string, names: ReadonlySet<string>): string | null {
  for (const [word] of text.matchAll(WORD)) {
    if (names.has(word)) return word;
  }
  return null;
}

/** Metodo 3: il tag `[…]` confrontato senza maiuscole e senza `FS25_`, da entrambe le parti. */
function tagMod(tag: string | null, tags: ReadonlyMap<string, string | null>): string | null {
  return tag === null ? null : (tags.get(tagKey(tag)) ?? null);
}

function tagKey(name: string): string {
  return name.toLowerCase().replace(TAG_PREFIX, '');
}

/**
 * Metodo 4: per ogni messaggio, la mod dell'ultimo `Load mod:` precedente, o `null`.
 * La finestra si chiude a un `Load dlc:` e all'ultimo `Load mod:` del log: dopo non si sa quando
 * l'ultima mod ha finito di caricarsi (§5.2, D-75).
 */
function loadingMods(
  messages: readonly LogMessage[],
  names: ReadonlySet<string>,
): (string | null)[] {
  const loads = messages.map((message) => loadedMod(message, names));
  let last = -1;
  loads.forEach((name, index) => {
    if (name !== null) last = index;
  });
  let current: string | null = null;
  return messages.map((message, index) => {
    const loaded = loads[index] ?? null;
    if (loaded !== null) {
      current = loaded;
      return null;
    }
    if (LOAD_DLC.test(headLine(message.text))) current = null;
    return index < last ? current : null;
  });
}

/**
 * `Load mod: NOME` con un nome dell'inventario. Le altre righe `Load mod:` non aprono né chiudono la finestra:
 * nei campioni `Load mod: Screenshot Mode (v…) by …` sembra scritta dalla mod stessa mentre si carica (§5.2).
 */
function loadedMod(message: LogMessage, names: ReadonlySet<string>): string | null {
  const name = LOAD_MOD.exec(headLine(message.text))?.[1]?.trim();
  return name !== undefined && names.has(name) ? name : null;
}

/** Metodo 5: per ogni millisecondo, quanti messaggi certi indicano ciascuna mod. */
function countByMillisecond(
  neighbours: readonly (string | null)[],
  stamps: readonly (number | null)[],
): Map<number, Map<string, number>> {
  const byMs = new Map<number, Map<string, number>>();
  neighbours.forEach((mod, index) => {
    const ms = stamps[index] ?? null;
    if (mod === null || ms === null) return;
    const counts = byMs.get(ms) ?? new Map<string, number>();
    counts.set(mod, (counts.get(mod) ?? 0) + 1);
    byMs.set(ms, counts);
  });
  return byMs;
}

/**
 * Metodo 5: la mod degli altri messaggi certi entro ±1 ms, solo se è una sola (con mod diverse non si sceglie, D-75).
 * `own` è la mod con cui il messaggio stesso è contato in `byMs`: si toglie, perché conta solo ciò che gli sta intorno.
 */
function nearbyMod(
  ms: number | null,
  own: string | null,
  byMs: ReadonlyMap<number, ReadonlyMap<string, number>>,
): string | null {
  if (ms === null) return null;
  const counts = new Map<string, number>();
  for (const at of [ms - 1, ms, ms + 1]) {
    for (const [mod, count] of byMs.get(at) ?? []) counts.set(mod, (counts.get(mod) ?? 0) + count);
  }
  if (own !== null) counts.set(own, (counts.get(own) ?? 0) - 1);
  const mods = [...counts].filter(([, count]) => count > 0).map(([mod]) => mod);
  return mods.length === 1 ? (mods[0] ?? null) : null;
}

/** Metodo 6: la prima voce del call stack con un `/mods/NOME/` valido. */
function stackMod(stack: readonly string[], names: ReadonlySet<string>): string | null {
  for (const entry of stack) {
    const mod = pathMod(entry, names);
    if (mod !== null) return mod;
  }
  return null;
}

/**
 * Tutte le mod che compaiono nelle voci del call stack, senza ripetizioni e nell'ordine dello stack.
 * Il metodo 6 usa solo la prima; l'indizio STACK_ALTRA_MOD le guarda tutte (§5.5).
 */
export function modsInStack(stack: readonly string[], names: ReadonlySet<string>): string[] {
  const found = new Set<string>();
  for (const entry of stack) {
    const mod = pathMod(entry, names);
    if (mod !== null) found.add(mod);
  }
  return [...found];
}

/** Candidata per l'origine del rumore: la mod di un `Load mod:` o di un messaggio con metodo certo. */
function sourceCandidate(message: LogMessage, context: Context): string | null {
  const loaded = loadedMod(message, context.names);
  if (loaded !== null) return loaded;
  if (INVENTORY_LINE.test(headLine(message.text))) return null;
  return firstCertain(certainClues(message, context));
}

/**
 * `AAAA-MM-GG HH:mm:ss.SSS` in millisecondi, o `null`. Il fuso non conta: servono solo le differenze
 * fra due righe dello stesso log (V-13).
 */
function millisecondsOf(timestamp: string | null): number | null {
  if (timestamp === null) return null;
  const ms = Date.parse(`${timestamp.replace(' ', 'T')}Z`);
  return Number.isNaN(ms) ? null : ms;
}

/** Le righe d'inventario e `Load mod:`/`Load dlc:` stanno su una riga sola: conta solo la prima. */
function headLine(text: string): string {
  const end = text.indexOf('\n');
  return end === -1 ? text : text.slice(0, end);
}
