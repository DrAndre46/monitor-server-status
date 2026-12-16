// Catalogo ModHub nella pagina Mod dell'interfaccia GIANTS (`mods.html?lang=en`, T-52; R-45, D-120;
// 02-design.md §6.4, §6.5). Dopo il form delle mod installate la pagina ha «New Mods»: l'elenco delle mod del
// catalogo, a pagine di 250 e per categoria. Ogni riga ha nome, versione, autore, file, peso, «Deps» e il
// pulsante `startmoddownload=<id>` (campione del 5/12).
// Solo logica pura, senza I/O: riceve l'HTML già letto. Cosa non è nella pagina non si inventa (P-09).

import type { ModHubCategory, ModHubEntry } from '../../shared/api-types';
import { MODHUB_ID_PATTERN } from '../../shared/commands';
import { decodeEntities, plainText } from './html-text';
import { titledValue } from './parse-mods-page';

/** Una pagina del catalogo: categorie, posizione nell'elenco e righe. La categoria e la pagina chieste non stanno qui. */
export interface ModHubCatalog {
  readonly categories: readonly ModHubCategory[];
  /** «1-250 of 5058»: da, a e totale delle mod della categoria. */
  readonly from: number;
  readonly to: number;
  readonly total: number;
  readonly entries: readonly ModHubEntry[];
}

export type ModHubCatalogParseErrorReason =
  /** La pagina di accesso al posto della pagina Mod: sessione non valida. */
  | 'LOGIN_PAGE'
  /** La pagina non ha la sezione del catalogo (D-123: può succedere con la partita accesa). */
  | 'NO_CATALOG'
  /** La sezione c'è e GIANTS scrive «No new mods are available» al posto della lista: catalogo vuoto (D-125). */
  | 'EMPTY_CATALOG'
  /** La pagina ha il catalogo, ma non nella forma attesa. */
  | 'UNEXPECTED_PAGE';

export class ModHubCatalogParseError extends Error {
  readonly reason: ModHubCatalogParseErrorReason;
  /** Testo fisso del parser, mai dati ricevuti: si può scrivere nei log e nel messaggio d'errore (D-123). */
  readonly detail: string;

  constructor(reason: ModHubCatalogParseErrorReason, detail: string) {
    super(`Catalogo ModHub di GIANTS non riconosciuto (${reason}): ${detail}`);
    this.name = 'ModHubCatalogParseError';
    this.reason = reason;
    this.detail = detail;
  }
}

// Come in parse-mods-page.ts: il campo password distingue la pagina di accesso
const LOGIN_FORM = /<input\b[^>]*\b(?:type\s*=\s*["']?password\b|name\s*=\s*["']?password\b)/i;
const CATALOG_START = '<h2 id="newMods">';
// Dopo il catalogo comincia il caricamento degli zip: non fa parte dell'elenco
const CATALOG_END = '<a name="modUpload">';
const ROW_START = '<div class="container-row grid-row">';
const OPTION = /<option id="optionCategory(\d+)" value="(\d+)"[^>]*>([^<]*)<\/option>/g;
const RANGE = /<span>(\d+)-(\d+) of (\d+)<\/span>/;
// Il testo di GIANTS al posto della lista quando non ha mod da mostrare (pagina vera del 16/12)
const EMPTY_NOTICE = /no new mods are available/i;
// Script e stili non sono testo da leggere
const SCRIPT_OR_STYLE = /<(script|style)\b[\s\S]*?<\/\1>/gi;
// L'id sta nel pulsante «Install»: è l'unico posto in cui la riga lo dà
const INSTALL_BUTTON = /<button [^>]*\bname="startmoddownload"[^>]*\bvalue="([^"]*)"/;

/** Legge il catalogo ModHub della pagina Mod. Lancia `ModHubCatalogParseError` se non è quella attesa. */
export function parseModHubCatalog(html: string): ModHubCatalog {
  if (LOGIN_FORM.test(html.slice(0, 64 * 1024))) {
    throw new ModHubCatalogParseError('LOGIN_PAGE', 'campo password nella pagina');
  }
  const start = html.indexOf(CATALOG_START);
  if (start < 0) throw new ModHubCatalogParseError('NO_CATALOG', 'manca il catalogo');
  const end = html.indexOf(CATALOG_END, start);
  const region = html.slice(start, end < 0 ? html.length : end);

  const [from, to, total] = readRange(region);

  const categories: ModHubCategory[] = [];
  for (const option of region.matchAll(OPTION)) {
    // Il numero dell'identificatore e quello del valore sono lo stesso: se non lo sono, la pagina è cambiata
    if (option[1] !== option[2]) throw unexpected('categoria con numero incoerente');
    categories.push({ id: Number(option[2]), label: plainText(option[3] ?? '') });
  }
  if (categories.length === 0) throw unexpected(`mancano le categorie; ${shapeOf(region)}`);

  const entries: ModHubEntry[] = [];
  // Il primo pezzo è l'intestazione della tabella: le righe sono quelle dopo
  for (const row of region.split(ROW_START).slice(1)) {
    if (!row.includes('<b>Filename</b>')) continue;
    const entry = readRow(row);
    if (entry !== null) entries.push(entry);
  }
  // Un intervallo che dice «da 1 a 250» con zero righe non è una pagina vuota: è una pagina non letta (P-09)
  if (entries.length === 0 && to >= from && total > 0) {
    throw unexpected(`nessuna riga nel catalogo; ${shapeOf(region)}`);
  }
  return { categories, from, to, total, entries };
}

/**
 * «1-250 of 5058»: da, a e totale. Senza, se GIANTS scrive che non ci sono mod il catalogo è vuoto (`EMPTY_CATALOG`,
 * D-125); altrimenti la pagina non è quella attesa e il motivo riporta i numeri (D-123).
 */
function readRange(region: string): readonly [number, number, number] {
  const range = RANGE.exec(region);
  if (range !== null) return [Number(range[1]), Number(range[2]), Number(range[3])];
  if (EMPTY_NOTICE.test(plainText(region.replace(SCRIPT_OR_STYLE, ' ')))) {
    throw new ModHubCatalogParseError(
      'EMPTY_CATALOG',
      'GIANTS scrive che non ci sono mod nel catalogo',
    );
  }
  throw unexpected(`manca la posizione nel catalogo («1-250 of …»); ${shapeOf(region)}`);
}

const IPV4 = /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g;
// Una parola così lunga è un codice o un percorso, non un testo da leggere
const LONG_TOKEN = /[A-Za-z0-9_-]{24,}/g;
const NOT_PLAIN = /[^\p{L}\p{N} .,:;!?()'’\-–«»…]/gu;
const EXCERPT_LENGTH = 160;

/**
 * Il testo che si vede nella sezione, ripulito: senza script e stili, solo lettere, cifre e punteggiatura semplice,
 * indirizzi IP e parole lunghe come codici sostituiti da «…», al massimo 160 caratteri. Serve solo quando la sezione
 * è vuota: dice cosa scrive GIANTS al posto del catalogo (D-123).
 */
function excerptOf(region: string): string {
  const text = plainText(region.replace(SCRIPT_OR_STYLE, ' '))
    .replace(IPV4, '…')
    .replace(LONG_TOKEN, '…')
    .replace(NOT_PLAIN, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text === '' ? 'nessun testo' : text.slice(0, EXCERPT_LENGTH);
}

/**
 * Numeri, e solo con la sezione vuota un estratto ripulito del suo testo: righe, categorie e dimensione dicono se
 * è vuota, a metà o piena senza la posizione; i tag contati e l'estratto dicono cosa c'è al posto del catalogo
 * (D-123).
 */
function shapeOf(region: string): string {
  const rows = region.split(ROW_START).length - 1;
  const options = [...region.matchAll(OPTION)].length;
  const shape = `${String(rows)} righe, ${String(options)} categorie, ${String(Math.round(region.length / 1024))} kB`;
  if (rows > 0 || options > 0) return shape;
  const count = (tag: string): number => region.split(`<${tag}`).length - 1;
  const tags = ['div', 'a', 'form', 'script', 'select', 'table']
    .map((tag) => `${tag} ${String(count(tag))}`)
    .join(', ');
  return `${shape}; tag: ${tags}; testo: «${excerptOf(region)}»`;
}

function unexpected(detail: string): ModHubCatalogParseError {
  return new ModHubCatalogParseError('UNEXPECTED_PAGE', detail);
}

/** Una riga del catalogo; `null` se non ha un id valido (senza id non si può installare né mostrare). */
function readRow(row: string): ModHubEntry | null {
  const id = INSTALL_BUTTON.exec(row)?.[1];
  if (id === undefined || !MODHUB_ID_PATTERN.test(id)) return null;
  return {
    id,
    file: titledValue(row, 'Filename') ?? '',
    title: titledValue(row, 'Name') ?? '',
    version: titledValue(row, 'Version') ?? '',
    author: titledValue(row, 'Author') ?? '',
    size: titledValue(row, 'Size') ?? '',
    deps: depsOf(row),
  };
}

// I nomi delle mod richieste stanno nell'attributo `title` del contenitore; la cella mostra solo quante sono
const DEPS_TITLE = /title="([^"]*)"[^>]*>\s*<div[^>]*>\s*<b>Deps<\/b>/;

function depsOf(row: string): string[] {
  const titled = DEPS_TITLE.exec(row)?.[1];
  if (titled === undefined) return [];
  return decodeEntities(titled)
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
}
