// Pagina Mod dell'interfaccia GIANTS (`mods.html?lang=en`): l'elenco delle mod presenti sul server, attive e
// non, con lo stato di ognuna e i blocchi di GIANTS (T-51; R-45, D-109; 02-design.md §6.4, §6.5).
// Solo logica pura, senza I/O: riceve l'HTML già letto. Il HTML è quello vero (campioni del 5/12): una riga
// `<div class="container-row grid-row">` per mod, con le celle Name, Version, Author, Filename, Size, Issues,
// ModHub e Active. Dopo il primo form comincia il catalogo di ModHub, che ha righe uguali e NON va letto.
// Cosa non è nella pagina non si inventa (P-09): una riga senza la cella Active fa rifiutare tutta la pagina.

import type { InstalledMod } from '../../shared/api-types';
import { decodeEntities, plainText } from './html-text';

/**
 * Un pacchetto DLC come lo elenca la pagina Mod (`.dlc`): sempre presente, senza azioni (D-124). Il nome è quello
 * del feed e del salvataggio: `pdlc_` più il file senza `.dlc`.
 */
export interface InstalledDlc {
  readonly name: string;
  readonly title: string;
  readonly version: string;
  readonly author: string;
  readonly active: boolean;
}

/** Ciò che serve di `mods.html` per gestire le mod. */
export interface ModsPage {
  /** L'indicatore in alto dice ONLINE: la partita è accesa. A partita ferma dice OFFLINE. */
  readonly serverOnline: boolean;
  /** Le mod (file `.zip`), nell'ordine della pagina. */
  readonly mods: readonly InstalledMod[];
  /** Pacchetti DLC (`.dlc`): sempre presenti, senza azioni, non si gestiscono. */
  readonly dlcCount: number;
  /** I DLC di cui la pagina dà file e stato (D-124); `dlcCount` conta anche una riga senza link che non lo dà. */
  readonly dlcs: readonly InstalledDlc[];
}

export type ModsPageParseErrorReason =
  /** La pagina di accesso al posto della pagina Mod: sessione non valida. */
  | 'LOGIN_PAGE'
  /** La pagina non ha la forma attesa. */
  | 'UNEXPECTED_PAGE';

export class ModsPageParseError extends Error {
  readonly reason: ModsPageParseErrorReason;
  /** Testo fisso del parser, mai dati ricevuti (D-123). */
  readonly detail: string;

  constructor(reason: ModsPageParseErrorReason, detail: string) {
    super(`Pagina Mod GIANTS non riconosciuta (${reason}): ${detail}`);
    this.name = 'ModsPageParseError';
    this.reason = reason;
    this.detail = detail;
  }
}

// Come in giants-control.ts: il campo password distingue la pagina di accesso
const LOGIN_FORM = /<input\b[^>]*\b(?:type\s*=\s*["']?password\b|name\s*=\s*["']?password\b)/i;
const STATUS_INDICATOR = /<div class="status-indicator (online|offline)">/;
const TABLE_START = '<h2>Mods</h2>';
// Il primo form è quello delle mod installate; poi viene il catalogo di ModHub (`<h2 id="newMods">`)
const TABLE_END = '</form>';
const ROW_START = '<div class="container-row grid-row">';
// Il link di scarico c'è solo per i file delle mod; i pacchetti DLC non lo hanno
const DOWNLOAD_LINK = /<a title="[^"]*" href="mods\/([^"]+)"/;
// Quando altre mod attive la richiedono, GIANTS toglie il pulsante e scrive chi la usa
const NEEDED_BY =
  /<span title="This mod cannot be (?:deleted|deactivated) because active mods depend on it:([^"]*)">/;
const DELETE_BUTTON = /<button [^>]*\bname="delete(?:active|inactive)"/;
// Nomi di file senza caratteri che cambierebbero il significato di un percorso o di un attributo
const SAFE_FILE_NAME = /^[^\p{Cc}"<>/\\]{1,255}$/u;

/** Legge la pagina Mod. Lancia `ModsPageParseError` se non è quella attesa. */
export function parseModsPage(html: string): ModsPage {
  if (LOGIN_FORM.test(html.slice(0, 64 * 1024))) {
    throw new ModsPageParseError('LOGIN_PAGE', 'campo password nella pagina');
  }
  const status = STATUS_INDICATOR.exec(html);
  if (status === null) throw unexpected("manca l'indicatore di stato del server");
  const start = html.indexOf(TABLE_START);
  if (start < 0) throw unexpected('manca la tabella delle mod');
  const end = html.indexOf(TABLE_END, start);
  const region = html.slice(start, end < 0 ? html.length : end);

  const mods: InstalledMod[] = [];
  const dlcs: InstalledDlc[] = [];
  let dlcCount = 0;
  // Il primo pezzo è l'intestazione della tabella: le righe sono quelle dopo
  for (const row of region.split(ROW_START).slice(1)) {
    // «Scarica tutte» e la quota di spazio hanno la stessa classe ma non sono mod
    if (!row.includes('<b>Filename</b>')) continue;
    const mod = readRow(row);
    if (mod === 'DLC') {
      dlcCount += 1;
      const dlc = readDlc(row);
      if (dlc !== null) dlcs.push(dlc);
    } else mods.push(mod);
  }
  if (mods.length === 0 && dlcCount === 0) throw unexpected('nessuna mod nella tabella');
  return { serverOnline: status[1] === 'online', mods, dlcCount, dlcs };
}

function unexpected(detail: string): ModsPageParseError {
  return new ModsPageParseError('UNEXPECTED_PAGE', detail);
}

const DLC_FILE = /^([A-Za-z0-9_][A-Za-z0-9_.-]*)\.dlc$/;

/** Un DLC della pagina; `null` se la riga non dà un file `.dlc` o la cella Active: non si inventa (P-09). */
function readDlc(row: string): InstalledDlc | null {
  const stem = DLC_FILE.exec(titledValue(row, 'Filename') ?? '')?.[1];
  const active = yesNo(cellText(row, 'Active'));
  if (stem === undefined || active === null) return null;
  return {
    name: `pdlc_${stem}`,
    title: titledValue(row, 'Name') ?? '',
    version: titledValue(row, 'Version') ?? '',
    author: titledValue(row, 'Author') ?? '',
    active,
  };
}

function readRow(row: string): InstalledMod | 'DLC' {
  const link = DOWNLOAD_LINK.exec(row);
  if (link === null) return 'DLC';
  const file = decodeEntities(link[1] ?? '');
  if (!SAFE_FILE_NAME.test(file)) throw unexpected('nome di file non valido in una riga');

  const active = yesNo(cellText(row, 'Active'));
  if (active === null) throw unexpected('cella Active illeggibile in una riga');
  // La cella ModHub non è essenziale: se manca vale «non da ModHub», la scelta prudente
  const modHub = yesNo(cellText(row, 'ModHub')) ?? false;
  const issues = Number(cellText(row, 'Issues') ?? '');

  return {
    file,
    title: titledValue(row, 'Name') ?? '',
    version: titledValue(row, 'Version') ?? '',
    author: titledValue(row, 'Author') ?? '',
    size: titledValue(row, 'Size') ?? '',
    active,
    modHub,
    issues: Number.isInteger(issues) && issues > 0 ? issues : 0,
    neededBy: readNeededBy(row),
  };
}

/** `null` = c'è il pulsante «elimina», quindi nessuna mod attiva la richiede; altrimenti chi la richiede. */
function readNeededBy(row: string): string[] | null {
  if (DELETE_BUTTON.test(row)) return null;
  const blocked = NEEDED_BY.exec(row);
  // Senza pulsante e senza la frase di GIANTS la mod è comunque bloccata, ma non si sa da chi
  if (blocked === null) return [];
  return decodeEntities(blocked[1] ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
}

function yesNo(text: string | null): boolean | null {
  if (text === 'Yes') return true;
  if (text === 'No') return false;
  return null;
}

// Il contenuto della cella che segue l'etichetta `<b>Etichetta</b>`; nelle celle non ci sono altri `<div>`
export function cellText(row: string, label: string): string | null {
  const match = new RegExp(`<b>${label}</b></div>\\s*<div[^>]*>([\\s\\S]*?)</div>`).exec(row);
  return match === null ? null : plainText(match[1] ?? '');
}

/**
 * Il valore intero di una cella: il suo contenitore lo ripete nell'attributo `title`, e lì non è mai
 * accorciato con i puntini come il testo di una cella stretta («Modding Association -...»).
 */
export function titledValue(row: string, label: string): string | null {
  const titled = new RegExp(`title="([^"]*)"[^>]*>\\s*<div[^>]*>\\s*<b>${label}</b>`).exec(row);
  const value = titled === null ? cellText(row, label) : plainText(titled[1] ?? '');
  return value === '' ? null : value;
}
