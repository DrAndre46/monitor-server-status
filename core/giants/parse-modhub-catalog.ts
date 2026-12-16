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

  const range = RANGE.exec(region);
  if (range === null) {
    throw unexpected(`manca la posizione nel catalogo («1-250 of …»); ${shapeOf(region)}`);
  }
  const [from, to, total] = [range[1], range[2], range[3]].map(Number) as [number, number, number];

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
 * Solo numeri, mai testo della pagina: righe, categorie e dimensione della sezione. Nel messaggio d'errore dicono
 * se la sezione è vuota, a metà o piena senza la posizione, e bastano a distinguere le cause (D-123).
 */
function shapeOf(region: string): string {
  const rows = region.split(ROW_START).length - 1;
  const options = [...region.matchAll(OPTION)].length;
  return `${String(rows)} righe, ${String(options)} categorie, ${String(Math.round(region.length / 1024))} kB`;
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
