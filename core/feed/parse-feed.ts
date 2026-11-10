// Parser del feed `dedicated-server-stats.xml` (T-08; R-12, R-20, R-30; 02-design.md §3.1, §4.1).
// Funzione pura, senza I/O. L'XML si legge con un lettore minimo scritto a mano, senza dipendenze (D-51).
// Gli errori non riportano mai testo del feed: potrebbe contenere i nomi dei giocatori (P-06).

import type { ModInfo, Player, PlayerVehicle, StatusResponse } from '../../shared/api-types';

/** Dati della partita, nella forma di `StatusResponse.server`. */
export type FeedServer = NonNullable<StatusResponse['server']>;

export interface ParsedFeed {
  /** `null` se il feed non riporta la partita (§4.1; formato da confermare con V-1 in T-28, D-51). */
  server: FeedServer | null;
  /** Solo gli slot occupati, nell'ordine del feed (R-20). */
  players: Player[];
  /** Mod attive, cioè quelle del salvataggio, DLC compresi (R-30). */
  mods: ModInfo[];
}

export type FeedParseErrorReason = 'INVALID_XML' | 'UNEXPECTED_FORMAT';

/** Errore tipizzato del parser (D-51): T-10 lo trasforma in `500 INTERNAL` (§4.4). */
export class FeedParseError extends Error {
  readonly reason: FeedParseErrorReason;

  constructor(reason: FeedParseErrorReason, detail: string) {
    const prefix =
      reason === 'INVALID_XML' ? 'XML del feed non valido' : 'Formato del feed inatteso';
    super(`${prefix}: ${detail}`);
    this.name = 'FeedParseError';
    this.reason = reason;
  }
}

/** Legge il feed e restituisce partita, giocatori connessi e mod attive. */
export function parseFeed(xml: string): ParsedFeed {
  const root = readXml(xml);
  if (root.name !== 'Server') throw unexpected("l'elemento radice non è <Server>");
  // §4.1: la partita c'è solo se nome e mappa sono valorizzati
  if (isBlank(root.attributes.get('name')) || isBlank(root.attributes.get('mapName'))) {
    return { server: null, players: [], mods: [] };
  }
  const slots = onlyChild(root, 'Slots');
  return {
    server: {
      name: requireAttribute(root, 'name'),
      mapName: requireAttribute(root, 'mapName'),
      version: requireAttribute(root, 'version'),
      slotsUsed: readCount(slots, 'numUsed'),
      slotsTotal: readCount(slots, 'capacity'),
    },
    players: readPlayers(root, slots),
    mods: onlyChild(root, 'Mods')
      .children.filter((c) => c.name === 'Mod')
      .map(readMod),
  };
}

// --- Dal documento XML ai tipi del contratto ----------------------------------------------------

function readPlayers(root: XmlElement, slots: XmlElement): Player[] {
  const vehicles = vehiclesByController(root);
  // Gli slot liberi hanno solo isUsed="false"; le coordinate x/y/z non escono mai (R-20)
  return slots.children
    .filter((slot) => slot.name === 'Player' && readBoolean(slot, 'isUsed'))
    .map((player) => {
      const name = requireText(player);
      return {
        name,
        isAdmin: readBoolean(player, 'isAdmin'),
        connectedMinutes: readCount(player, 'uptime'), // minuti dall'ultimo ingresso (V-3)
        vehicle: vehicles.get(name) ?? null,
      };
    });
}

/**
 * Veicoli guidati, per nome del giocatore: `Vehicle@controller` è l'unico legame che il feed offre (D-68).
 * Si leggono solo i veicoli con un controller (gli altri sono ~100 mezzi e attrezzi parcheggiati);
 * se due veicoli hanno lo stesso controller vale il primo.
 */
function vehiclesByController(root: XmlElement): Map<string, PlayerVehicle> {
  const byController = new Map<string, PlayerVehicle>();
  // <Vehicles> può mancare (nessun mezzo in partita): allora nessuno guida, non è un formato inatteso
  for (const section of root.children.filter((c) => c.name === 'Vehicles')) {
    for (const vehicle of section.children) {
      const controller = vehicle.attributes.get('controller');
      if (vehicle.name !== 'Vehicle' || controller === undefined || controller.trim() === '')
        continue;
      if (!byController.has(controller)) byController.set(controller, readVehicle(vehicle));
    }
  }
  return byController;
}

function readVehicle(vehicle: XmlElement): PlayerVehicle {
  return {
    name: requireAttribute(vehicle, 'name'),
    category: requireAttribute(vehicle, 'category'),
    type: requireAttribute(vehicle, 'type'),
    levels: readLevels(vehicle),
    isAiActive: vehicle.attributes.has('isAIActive') ? readBoolean(vehicle, 'isAIActive') : null,
  };
}

/** `fillTypes="DIESEL AIR"` e `fillLevels="308.973 3096.561"` sono due liste da leggere in parallelo. */
function readLevels(vehicle: XmlElement): PlayerVehicle['levels'] {
  const types = splitList(vehicle.attributes.get('fillTypes'));
  const levels = splitList(vehicle.attributes.get('fillLevels'));
  if (types.length !== levels.length) return []; // liste che non combaciano: meglio nessun livello che livelli sbagliati
  return types.map((fillType, index) => ({ fillType, level: toLevel(levels[index] ?? '') }));
}

function splitList(value: string | undefined): string[] {
  const text = (value ?? '').trim();
  return text === '' ? [] : text.split(/\s+/);
}

function toLevel(value: string): number {
  if (!/^-?\d+(\.\d+)?$/.test(value)) throw unexpected('fillLevels in <Vehicle> non è un numero');
  return Number(value);
}

function readMod(mod: XmlElement): ModInfo {
  const name = requireAttribute(mod, 'name');
  if (name === '') throw unexpected('<Mod> con il nome vuoto');
  return {
    name,
    title: mod.text.trim(),
    // GIANTS codifica due volte autore e versione (`&amp;#93;` per `]`): si decodificano ancora (D-52)
    author: decodeEntities(requireAttribute(mod, 'author')).text,
    version: decodeEntities(requireAttribute(mod, 'version')).text,
    hash: requireAttribute(mod, 'hash'),
    isDlc: name.startsWith('pdlc_'),
  };
}

function onlyChild(parent: XmlElement, name: string): XmlElement {
  const [child, ...others] = parent.children.filter((element) => element.name === name);
  if (child === undefined || others.length > 0) {
    throw unexpected(`<${name}> mancante o ripetuto in <${parent.name}>`);
  }
  return child;
}

function requireAttribute(element: XmlElement, name: string): string {
  const value = element.attributes.get(name);
  if (value === undefined) throw unexpected(`attributo ${name} mancante in <${element.name}>`);
  return value;
}

function requireText(element: XmlElement): string {
  const text = element.text.trim();
  if (text === '') throw unexpected(`<${element.name}> senza testo`);
  return text;
}

function readCount(element: XmlElement, name: string): number {
  const value = requireAttribute(element, name);
  if (!/^\d+$/.test(value)) {
    throw unexpected(`${name} in <${element.name}> non è un numero intero`);
  }
  return Number(value);
}

function readBoolean(element: XmlElement, name: string): boolean {
  const value = requireAttribute(element, name);
  if (value !== 'true' && value !== 'false') {
    throw unexpected(`${name} in <${element.name}> non è true o false`);
  }
  return value === 'true';
}

function isBlank(value: string | undefined): boolean {
  return value === undefined || value.trim() === '';
}

function unexpected(detail: string): FeedParseError {
  return new FeedParseError('UNEXPECTED_FORMAT', detail);
}

// --- Lettore XML minimo (D-51) ------------------------------------------------------------------
// Copre ciò che serve al feed: elementi, attributi, testo, entità, commenti, CDATA e la
// dichiarazione `<?xml …?>`. Rifiuta tutto il resto (es. DOCTYPE), così un documento rotto o una
// pagina HTML al posto del feed diventano un errore e non dati sbagliati.

interface XmlElement {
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

function readXml(source: string): XmlElement {
  // Il feed inizia con un BOM UTF-8 (01-requisiti §0): non fa parte del documento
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
  const text = raw.replace(/\r\n?/g, '\n'); // il feed ha fine riga CRLF
  parent.text += isCdata ? text : decodeOrFail(state, text);
}

function decodeOrFail(state: ReaderState, raw: string): string {
  const { text, valid } = decodeEntities(raw);
  if (!valid) throw invalidXml(state, "& che non apre un'entità valida");
  return text;
}

/** Sostituisce le entità; `valid` è falso se un `&` non ne apre una, che resta com'è nel testo. */
function decodeEntities(raw: string): { text: string; valid: boolean } {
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

function invalidXml(state: ReaderState, reason: string): FeedParseError {
  const line = state.xml.slice(0, state.pos).split('\n').length;
  return new FeedParseError('INVALID_XML', `${reason} (riga ${line})`);
}
