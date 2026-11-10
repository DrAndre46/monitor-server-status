// Parser della pagina `logs.html` dell'interfaccia GIANTS (T-34; R-40, R-41, D-36; 02-design.md §5.1, §6.4).
// Funzione pura, senza I/O. Gli errori non riportano mai testo della pagina: il log contiene i nomi dei giocatori (P-06).
// Il formato reale della pagina non è ancora stato visto (V-2, V-11): ci si fida solo di ciò che 01-requisiti.md §0 descrive.

export interface ParsedLogPage {
  /** Nome del file mostrato, dallo script della pagina (`var logFile = "…"`). */
  logFile: string;
  /** `true` se il file è ancora in scrittura (`var logActive = 1`, V-2). */
  logActive: boolean;
  /** Testo del log con le entità HTML decodificate; conserva i fine riga originali (LF o CRLF). */
  text: string;
  /** Righe del testo, divise su LF e CRLF; l'a-capo finale non genera una riga vuota in più. */
  lines: string[];
}

export type LogPageParseErrorReason =
  /** Al posto dei log è arrivata la pagina di accesso: sessione assente o scaduta. */
  | 'LOGIN_PAGE'
  /** La pagina non è quella dei log: manca `<div id="log_textarea">` (o non si chiude). */
  | 'MISSING_LOG_TEXTAREA'
  /** C'è il log, ma lo script non dichiara `logFile` o `logActive` come previsto. */
  | 'MISSING_LOG_INFO';

/** Errore tipizzato del parser, sul modello di `FeedParseError`: T-16 distingue `LOGIN_PAGE` dagli altri. */
export class LogPageParseError extends Error {
  readonly reason: LogPageParseErrorReason;

  constructor(reason: LogPageParseErrorReason, detail: string) {
    super(`Pagina dei log non leggibile: ${detail}`);
    this.name = 'LogPageParseError';
    this.reason = reason;
  }
}

// `[^>]*` basta: gli attributi del tag non contengono `>` e il testo del log ha `<` e `>` sempre come entità
const LOG_DIV_OPEN = /<div\b[^>]*\bid\s*=\s*["']log_textarea["'][^>]*>/i;
const DIV_CLOSE = /<\/div\s*>/i;
const LOG_FILE = /\blogFile\s*=\s*(?:"([^"]*)"|'([^']*)')/;
const LOG_ACTIVE = /\blogActive\s*=\s*(\d+)/;
// DA VERIFICARE (V-11): la pagina di accesso reale non è mai stata vista; si riconosce dal campo password
const LOGIN_FORM = /<input\b[^>]*\b(?:type\s*=\s*["']?password\b|name\s*=\s*["']?password\b)/i;

/** Legge la pagina dei log e ne ricava nome del file, stato di scrittura e testo. */
export function parseLogPage(html: string): ParsedLogPage {
  const textarea = findLogTextarea(html);
  if (!textarea) {
    if (LOGIN_FORM.test(html)) {
      throw new LogPageParseError('LOGIN_PAGE', 'è arrivata la pagina di accesso');
    }
    throw new LogPageParseError('MISSING_LOG_TEXTAREA', 'manca il contenitore del log');
  }
  // Lo script si cerca fuori dal log, così un testo come `logActive = 0` scritto nel log non lo confonde
  const rest = html.slice(0, textarea.start) + html.slice(textarea.end);
  const text = decodeEntities(html.slice(textarea.start, textarea.end));
  return { ...readLogInfo(rest), text, lines: splitLines(text) };
}

/** Posizione del contenuto di `<div id="log_textarea">…</div>`, o `null` se non c'è o non si chiude. */
function findLogTextarea(html: string): { start: number; end: number } | null {
  const open = LOG_DIV_OPEN.exec(html);
  if (!open) return null;
  const start = open.index + open[0].length;
  const close = DIV_CLOSE.exec(html.slice(start));
  return close ? { start, end: start + close.index } : null;
}

function readLogInfo(html: string): Pick<ParsedLogPage, 'logFile' | 'logActive'> {
  const file = LOG_FILE.exec(html);
  const logFile = file?.[1] ?? file?.[2];
  const active = LOG_ACTIVE.exec(html);
  if (!logFile || !active) {
    throw new LogPageParseError('MISSING_LOG_INFO', 'lo script non dichiara logFile e logActive');
  }
  return { logFile, logActive: Number(active[1]) === 1 };
}

function splitLines(text: string): string[] {
  const lines = text.split(/\r\n|\n/);
  // un testo che finisce con a-capo darebbe una riga vuota finale che nel file non c'è
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

/**
 * Decodifica le entità HTML in un solo passaggio, così `&amp;lt;` diventa `&lt;` e non `<`.
 * Una entità sconosciuta o un codice fuori intervallo restano com'erano: meglio un `&…;` visibile che un carattere inventato.
 */
function decodeEntities(text: string): string {
  const pattern = /&(?:#(\d+)|#[xX]([0-9a-fA-F]+)|([a-zA-Z]+));/g;
  return text.replace(
    pattern,
    (entity: string, dec?: string, hex?: string, name?: string): string => {
      if (name !== undefined) return NAMED_ENTITIES[name] ?? entity;
      const code = dec !== undefined ? Number(dec) : parseInt(hex ?? '', 16);
      const valid = code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
      return valid ? String.fromCodePoint(code) : entity;
    },
  );
}
