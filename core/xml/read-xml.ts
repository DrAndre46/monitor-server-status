// Lettore XML minimo, scritto a mano e senza dipendenze (D-51; spostato qui da `core/feed/parse-feed.ts` in T-26).
// Serve al feed e al salvataggio. Copre ciò che serve a loro: elementi, attributi, testo, entità, commenti,
// CDATA e la dichiarazione `<?xml …?>`. Rifiuta tutto il resto (es. DOCTYPE), così un documento rotto o una
// pagina HTML al posto dell'XML diventano un errore e non dati sbagliati.
// Gli errori non riportano mai testo del documento: potrebbe contenere i nomi dei giocatori (P-06).

/** Errore di sintassi del lettore: chi lo usa lo trasforma nel proprio errore tipizzato (es. `FeedParseError`). */
export class XmlSyntaxError extends Error {
  /** Cosa non va e in che riga, per esempio `tag di chiusura che non corrisponde (riga 3)`. */
  readonly detail: string;

  constructor(detail: string) {
    super(`XML non valido: ${detail}`);
    this.name = 'XmlSyntaxError';
    this.detail = detail;
  }
}

export interface XmlElement {
  name: string;
  attributes: Map<string, string>; // Map e non oggetto: un attributo `constructor` resta un dato
  children: XmlElement[];
  text: string;
}

interface ReaderState {
  readonly xml: string;
  pos: number; // inizio del token corrente: serve per la riga negli errori
  root: XmlElement | null;
  stack: XmlElement[];
}

const NAME = '[A-Za-z_][\\w.:-]*';
// Dentro un attributo `<` non è ammesso, quindi un tag rotto non "mangia" quelli successivi
const ATTRIBUTE = new RegExp(`\\s+(${NAME})\\s*=\\s*(?:"([^<"]*)"|'([^<']*)')`, 'g');
const TAG_ATTRIBUTES = `(?:\\s+${NAME}\\s*=\\s*(?:"[^<"]*"|'[^<']*'))*`;
// Un'alternativa per tipo di token; `y` (sticky) obbliga il token a iniziare esattamente in `pos`
const TOKEN = new RegExp(
  [
    '(<!--[\\s\\S]*?-->|<\\?[\\s\\S]*?\\?>)', // 1: commento o dichiarazione, si ignorano
    '<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>', // 2: testo letterale
    `</(${NAME})\\s*>`, // 3: tag di chiusura
    `<(${NAME})(${TAG_ATTRIBUTES})\\s*(/?)>`, // 4, 5, 6: tag di apertura (o vuoto, con `/`)
    '([^<]+)', // 7: testo
  ].join('|'),
  'y',
);
const ENTITY = /&(?:([A-Za-z]+)|#(\d+)|#x([\dA-Fa-f]+));|&/g;
const NAMED_ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
]);

/** Legge un documento XML e restituisce l'elemento radice; `XmlSyntaxError` se non è valido. */
export function readXml(source: string): XmlElement {
  // Feed e salvataggio iniziano con un BOM UTF-8 (01-requisiti §0): non fa parte del documento
  const xml = source.startsWith('\uFEFF') ? source.slice(1) : source;
  const state: ReaderState = { xml, pos: 0, root: null, stack: [] };
  while (state.pos < xml.length) {
    TOKEN.lastIndex = state.pos;
    const match = TOKEN.exec(xml);
    if (match === null) throw invalidXml(state, 'markup non valido');
    handleToken(state, match);
    state.pos = TOKEN.lastIndex;
  }
  if (state.stack.length > 0) throw invalidXml(state, 'documento troncato, elementi non chiusi');
  if (state.root === null) throw invalidXml(state, 'nessun elemento');
  return state.root;
}

function handleToken(state: ReaderState, match: RegExpExecArray): void {
  const [, skipped, cdata, closing, opening, attributes, slash, text]: (string | undefined)[] =
    match;
  if (skipped !== undefined) return;
  if (closing !== undefined) return closeElement(state, closing);
  if (opening !== undefined) return openElement(state, opening, attributes ?? '', slash === '/');
  if (cdata !== undefined) return appendText(state, cdata, true);
  if (text !== undefined) return appendText(state, text, false);
}

function openElement(state: ReaderState, name: string, raw: string, selfClosing: boolean): void {
  const element: XmlElement = {
    name,
    attributes: readAttributes(state, raw),
    children: [],
    text: '',
  };
  const parent = state.stack.at(-1);
  if (parent !== undefined) parent.children.push(element);
  else if (state.root !== null) throw invalidXml(state, 'più di un elemento radice');
  else state.root = element;
  if (!selfClosing) state.stack.push(element);
}

function closeElement(state: ReaderState, name: string): void {
  const open = state.stack.pop();
  if (open?.name !== name) throw invalidXml(state, 'tag di chiusura che non corrisponde');
}

function readAttributes(state: ReaderState, raw: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const [, name = '', doubleQuoted, singleQuoted] of raw.matchAll(ATTRIBUTE)) {
    if (attributes.has(name)) throw invalidXml(state, 'attributo ripetuto');
    // Come vuole XML, a capo e tabulazioni dentro un attributo valgono uno spazio
    const value = (doubleQuoted ?? singleQuoted ?? '').replace(/\r\n?|[\n\t]/g, ' ');
    attributes.set(name, decodeOrFail(state, value));
  }
  return attributes;
}

function appendText(state: ReaderState, raw: string, isCdata: boolean): void {
  const parent = state.stack.at(-1);
  if (parent === undefined) {
    if (isCdata || /\S/.test(raw)) throw invalidXml(state, "testo fuori dall'elemento radice");
    return;
  }
  const text = raw.replace(/\r\n?/g, '\n'); // feed e salvataggio hanno fine riga CRLF
  parent.text += isCdata ? text : decodeOrFail(state, text);
}

function decodeOrFail(state: ReaderState, raw: string): string {
  const { text, valid } = decodeEntities(raw);
  if (!valid) throw invalidXml(state, "& che non apre un'entità valida");
  return text;
}

/** Sostituisce le entità; `valid` è falso se un `&` non ne apre una, che resta com'è nel testo. */
export function decodeEntities(raw: string): { text: string; valid: boolean } {
  let valid = true;
  const text = raw.replace(
    ENTITY,
    (match, name?: string, decimal?: string, hex?: string): string => {
      const char = entityChar(name, decimal, hex);
      if (char === null) valid = false;
      return char ?? match;
    },
  );
  return { text, valid };
}

function entityChar(name?: string, decimal?: string, hex?: string): string | null {
  if (name !== undefined) return NAMED_ENTITIES.get(name) ?? null;
  const code = decimal !== undefined ? Number(decimal) : parseInt(hex ?? '', 16);
  // Solo punti di codice Unicode validi: niente zero, surrogati o valori oltre U+10FFFF
  const valid = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
  return valid ? String.fromCodePoint(code) : null;
}

function invalidXml(state: ReaderState, reason: string): XmlSyntaxError {
  const line = state.xml.slice(0, state.pos).split('\n').length;
  return new XmlSyntaxError(`${reason} (riga ${line})`);
}
