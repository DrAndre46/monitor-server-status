// Tokenizer del log del server (T-17; R-41; 02-design.md §5.1, passo 2).
// Funzione pura, senza I/O: dal testo del log ricava messaggi ed eventi. Non spiega né attribuisce nulla (T-18…T-21).
// Il log contiene i nomi dei giocatori (P-06): i commenti e i test di questo modulo usano solo nomi anonimi.

export type LogLevel = 'error' | 'warning' | 'info';

/**
 * Ciò che sta tra parentesi dopo il livello: `Warning (performance):` oppure `Warning (Z://…/mods/X/a.xml):`.
 * `other` per il resto: nei campioni non compare e non se ne indovina il senso (P-09).
 */
export type LogQualifier = 'performance' | 'path' | 'other';

export interface LogMessage {
  /** Prima riga del messaggio nel testo del log, da 1. */
  line: number;
  /** Ultima riga del messaggio, con continuazioni e call stack. */
  endLine: number;
  /**
   * `AAAA-MM-GG HH:mm:ss.SSS` come scritto nel log, senza fuso: l'ora è in UTC su Bisect (V-13, D-71);
   * `analyze.ts` la converte in ISO con `SERVER_TIMEZONE`. `null` per le righe dell'intestazione, che non hanno timestamp.
   */
  timestamp: string | null;
  /** `null` per le righe senza livello (`Load mod: X`, `[TAG] testo`, …). */
  level: LogLevel | null;
  /** `null` se il livello non ha parentesi, o se non c'è il livello. */
  qualifier: LogQualifier | null;
  /** Tag della mod `[X]` all'inizio del testo o subito dopo il livello, senza parentesi; `null` se manca. */
  tag: string | null;
  /**
   * La riga com'è scritta nel log, senza timestamp né rientro (quindi con livello, `file.lua:N:` e tag),
   * seguita dalle righe di continuazione senza timestamp, divise da `\n`. Senza spazi ai bordi.
   * Il call stack non c'è: sta in `stack`.
   */
  text: string;
  /** Voci del `LUA call stack:` che segue il messaggio, senza il `=` iniziale (`dataS/scripts/main.lua:1219 update`). */
  stack: string[];
}

export type LogEventKind = 'joined' | 'left' | 'lost-connection' | 'saved';

/** Riga di evento senza livello: serve alle informazioni di sessione, non ai messaggi da spiegare (R-41). */
export interface LogEvent {
  kind: LogEventKind;
  /** Riga nel testo del log, da 1. */
  line: number;
  /** Come in `LogMessage.timestamp`; gli eventi ce l'hanno sempre. */
  timestamp: string;
  /** Nome del giocatore per `joined`, `left` e `lost-connection`; `null` per `saved`. */
  player: string | null;
}

export interface TokenizedLog {
  /** Nell'ordine del log. Ogni riga del testo sta in un solo messaggio o in un solo evento. */
  messages: LogMessage[];
  /** Nell'ordine del log. */
  events: LogEvent[];
}

// Il testo dopo l'orario può mancare: una mod che stampa su più righe lascia una riga con il solo timestamp
const STAMPED = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3})(?: (.*))?$/;
// Forme viste: `Error:`, `Warning:`, `Info:`, `Warning (…):`, `Error (…):` e `file.lua:N: Warning:`.
// `\S+` per il file: nei campioni non ha spazi. Il qualificatore si ferma al primo `):`, perché un percorso può avere `)`
const LEVEL = /^(?:\S+\.lua:\d+: )?(Error|Warning|Info)(?: \((.*?)\))?:(?=\s|$)/;
// Nei campioni il tag ha anche spazi e minuscole (`[ADS Battery Isolator]`, `[RealisticFirstPerson]`)
const TAG = /^\[([^[\]]+)\]/;
const STACK_HEADER = 'LUA call stack:';
const STACK_ENTRY = /^\s*=(.*)$/;
const SAVED = /^Game saved successfully\b/;
const PLAYER_EVENTS: readonly (readonly [RegExp, LogEventKind])[] = [
  [/^(.+) joined the game$/, 'joined'],
  [/^(.+) left the game$/, 'left'],
  [/^(.+) lost connection to the game$/, 'lost-connection'],
];

interface Head {
  level: LogLevel | null;
  qualifier: LogQualifier | null;
  tag: string | null;
}

/** Messaggio ancora aperto: `lines` e `inStack` servono solo finché arrivano righe, poi `finish` li toglie. */
interface Draft extends Head {
  line: number;
  endLine: number;
  timestamp: string | null;
  lines: string[];
  stack: string[];
  inStack: boolean;
}

interface State {
  drafts: Draft[];
  events: LogEvent[];
  /** Ultimo messaggio aperto; `null` all'inizio e dopo un evento. */
  current: Draft | null;
}

/**
 * Divide il log in messaggi ed eventi. Accetta LF e CRLF e dà lo stesso risultato (R-41).
 *
 * - Una riga con timestamp apre un messaggio. `LUA call stack:` non ne apre uno: le sue voci vanno al messaggio che la precede.
 * - Una riga senza timestamp continua il messaggio con timestamp che la precede. Prima del primo timestamp (intestazione)
 *   e dopo un evento non c'è nulla da continuare: la riga sta da sola.
 * - Un evento chiude il messaggio in corso, così nulla gli si attacca a cavallo dell'evento.
 */
export function tokenizeLog(text: string): TokenizedLog {
  const state: State = { drafts: [], events: [], current: null };
  for (const [index, raw] of splitLines(text).entries()) {
    const stamped = STAMPED.exec(raw);
    if (stamped) {
      const body: string | undefined = stamped[2];
      readStamped(state, index + 1, stamped[1], (body ?? '').trim());
    } else {
      readUnstamped(state, index + 1, raw);
    }
  }
  return { messages: state.drafts.map(finish), events: state.events };
}

function readStamped(state: State, line: number, timestamp: string, body: string): void {
  const { current } = state;
  if (body === STACK_HEADER) {
    // Senza un messaggio con timestamp a cui appartenere, il call stack diventa un messaggio a sé
    const owner =
      current !== null && current.timestamp !== null ? current : open(state, line, timestamp, body);
    owner.inStack = true;
    owner.endLine = line;
    return;
  }
  const head = parseHead(body);
  // Gli eventi sono "senza livello" (R-41): `Warning: X joined the game` resta un messaggio
  const event = head.level === null && head.tag === null ? matchEvent(body, timestamp, line) : null;
  if (event) {
    state.events.push(event);
    state.current = null;
    return;
  }
  open(state, line, timestamp, body, head);
}

function readUnstamped(state: State, line: number, raw: string): void {
  const { current } = state;
  if (current === null || current.timestamp === null) {
    open(state, line, null, raw.trim());
    return;
  }
  current.endLine = line;
  // `=file.lua:N funzione` è una voce di stack solo dopo `LUA call stack:`; altrove è testo come un altro
  const entry = current.inStack ? STACK_ENTRY.exec(raw) : null;
  if (entry) current.stack.push(entry[1].trim());
  else current.lines.push(raw);
}

function open(
  state: State,
  line: number,
  timestamp: string | null,
  body: string,
  head: Head = parseHead(body),
): Draft {
  const draft: Draft = {
    ...head,
    line,
    endLine: line,
    timestamp,
    lines: [body],
    stack: [],
    inStack: false,
  };
  state.drafts.push(draft);
  state.current = draft;
  return draft;
}

function parseHead(body: string): Head {
  const found = LEVEL.exec(body);
  // Il tag può seguire il livello (`Info: [ADS] testo`) o aprire la riga (`[ADS] testo`)
  const rest = found ? body.slice(found[0].length).trimStart() : body;
  const tag = TAG.exec(rest)?.[1].trim() ?? null;
  if (!found) return { level: null, qualifier: null, tag };
  const qualifier: string | undefined = found[2];
  return {
    level: levelOf(found[1]),
    qualifier: qualifier === undefined ? null : qualifierKind(qualifier),
    tag,
  };
}

function levelOf(name: string): LogLevel {
  if (name === 'Error') return 'error';
  return name === 'Warning' ? 'warning' : 'info';
}

function qualifierKind(qualifier: string): LogQualifier {
  if (qualifier === 'performance') return 'performance';
  return /[\\/]/.test(qualifier) ? 'path' : 'other';
}

function matchEvent(body: string, timestamp: string, line: number): LogEvent | null {
  if (SAVED.test(body)) return { kind: 'saved', line, timestamp, player: null };
  for (const [pattern, kind] of PLAYER_EVENTS) {
    const player: string | undefined = pattern.exec(body)?.[1];
    if (player !== undefined) return { kind, line, timestamp, player: player.trim() };
  }
  return null;
}

function finish(draft: Draft): LogMessage {
  return {
    line: draft.line,
    endLine: draft.endLine,
    timestamp: draft.timestamp,
    level: draft.level,
    qualifier: draft.qualifier,
    tag: draft.tag,
    // `trim` toglie anche la riga vuota iniziale dei blocchi che partono da un timestamp senza testo
    text: draft.lines.join('\n').trim(),
    stack: draft.stack,
  };
}

// Stessa regola di `parse-log-page.ts`: l'a-capo finale non genera una riga vuota in più.
// Qui si divide di nuovo perché LF e CRLF devono dare lo stesso risultato anche partendo dal testo (T-17).
function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}
