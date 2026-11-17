// Parser del salvataggio `careerSavegame` (T-26; R-32, R-33, D-70; 02-design.md §5.4, §5.5).
// Funzione pura, senza I/O. Legge solo le voci `<mod>`: il resto del file (soldi, impostazioni, terreni) è fuori ambito
// e non entra mai nel risultato (§7 dei requisiti). L'XML si legge con `core/xml/read-xml.ts`.
// Gli errori non riportano mai testo del salvataggio, solo il nome dell'attributo o dell'elemento (P-06).

import { XmlSyntaxError, readXml, type XmlElement } from '../xml/read-xml';

/** Mod o DLC che il salvataggio richiede per la partita (`<mod modName title version required fileHash>`). */
export interface SavegameMod {
  /** Nome tecnico, es. `FS25_Crai2`. */
  name: string;
  title: string;
  /** Com'è scritta nel salvataggio, spazi compresi (`1.0.0.0 [RC]`). Qui non c'è la doppia codifica del feed (D-52). */
  version: string;
  /** `required="true"`: il salvataggio non si apre senza questa mod (nei campioni solo la mappa). */
  required: boolean;
  hash: string;
  /** Nome con prefisso `pdlc_`: DLC di GIANTS. */
  isDlc: boolean;
}

export interface ParsedSavegame {
  /** Nell'ordine del file, DLC compresi (1001 il 28/10, 989 il 10/11). */
  mods: SavegameMod[];
}

export type SavegameParseErrorReason = 'INVALID_XML' | 'UNEXPECTED_FORMAT';

/** Errore tipizzato del parser: l'analisi lo tratta come «salvataggio non letto» (§3.2). */
export class SavegameParseError extends Error {
  readonly reason: SavegameParseErrorReason;

  constructor(reason: SavegameParseErrorReason, detail: string) {
    const prefix =
      reason === 'INVALID_XML'
        ? 'XML del salvataggio non valido'
        : 'Formato del salvataggio inatteso';
    super(`${prefix}: ${detail}`);
    this.name = 'SavegameParseError';
    this.reason = reason;
  }
}

const DLC_PREFIX = 'pdlc_';

/**
 * Legge il salvataggio e restituisce le sue mod. Una pagina HTML o un altro XML al posto del salvataggio
 * sono un errore, non «nessuna mod»: la radice deve essere `<careerSavegame>`.
 */
export function parseSavegame(xml: string): ParsedSavegame {
  const root = readSavegameXml(xml);
  if (root.name !== 'careerSavegame') throw unexpected("l'elemento radice non è <careerSavegame>");
  return { mods: root.children.filter((child) => child.name === 'mod').map(readMod) };
}

function readSavegameXml(xml: string): XmlElement {
  try {
    return readXml(xml);
  } catch (error) {
    if (error instanceof XmlSyntaxError) throw new SavegameParseError('INVALID_XML', error.detail);
    throw error;
  }
}

function readMod(mod: XmlElement): SavegameMod {
  const name = requireAttribute(mod, 'modName');
  if (name.trim() === '') throw unexpected('<mod> con il nome vuoto');
  return {
    name,
    title: requireAttribute(mod, 'title'),
    version: requireAttribute(mod, 'version'),
    required: readBoolean(mod, 'required'),
    hash: requireAttribute(mod, 'fileHash'),
    isDlc: name.startsWith(DLC_PREFIX),
  };
}

function requireAttribute(element: XmlElement, name: string): string {
  const value = element.attributes.get(name);
  if (value === undefined) throw unexpected(`attributo ${name} mancante in <${element.name}>`);
  return value;
}

function readBoolean(element: XmlElement, name: string): boolean {
  const value = requireAttribute(element, name);
  if (value !== 'true' && value !== 'false') {
    throw unexpected(`${name} in <${element.name}> non è true o false`);
  }
  return value === 'true';
}

function unexpected(detail: string): SavegameParseError {
  return new SavegameParseError('UNEXPECTED_FORMAT', detail);
}
