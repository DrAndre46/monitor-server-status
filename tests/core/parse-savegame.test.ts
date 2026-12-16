// Parser del salvataggio (T-26; R-32, R-33; 02-design.md §5.4). Fixture: `careerSavegame.xml` del 28/10 (BOM, CRLF).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseFeed } from '../../core/feed/parse-feed';
import {
  SavegameParseError,
  parseSavegame,
  type SavegameParseErrorReason,
} from '../../core/savegame/parse-savegame';

const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
// `toString('utf8')` conserva il BOM iniziale, come lo restituisce il server
const SAVEGAME = readFileSync(join(fixtures, 'careerSavegame.xml')).toString('utf8');
const FEED = readFileSync(join(fixtures, 'feed-acceso.xml')).toString('utf8');

/** Esegue il parser e restituisce l'errore tipizzato; fallisce se il parser non lancia. */
function parseError(xml: string): SavegameParseError {
  try {
    parseSavegame(xml);
  } catch (error) {
    if (error instanceof SavegameParseError) return error;
    throw error;
  }
  throw new Error('il parser non ha lanciato nessun errore');
}

function expectError(xml: string, reason: SavegameParseErrorReason): SavegameParseError {
  const error = parseError(xml);
  expect(error.reason).toBe(reason);
  return error;
}

function modNamed(name: string) {
  const mod = parseSavegame(SAVEGAME).mods.find((m) => m.name === name);
  expect(mod, `mod ${name} nel fixture`).toBeDefined();
  return mod;
}

describe('parseSavegame sul fixture del 28/10', () => {
  const { mods } = parseSavegame(SAVEGAME);

  it('legge il fixture anche se inizia con il BOM e ha fine riga CRLF', () => {
    expect(SAVEGAME.charCodeAt(0)).toBe(0xfeff);
    expect(SAVEGAME).toContain('\r\n');
    expect(parseSavegame(SAVEGAME.slice(1))).toEqual({ mods });
  });

  it('dà lo stesso risultato con fine riga LF', () => {
    expect(parseSavegame(SAVEGAME.replaceAll('\r\n', '\n'))).toEqual({ mods });
  });

  it('trova le 1001 voci, 9 DLC e una sola richiesta (la mappa; 01-requisiti §0)', () => {
    expect(mods).toHaveLength(1001);
    expect(mods.filter((mod) => mod.isDlc)).toHaveLength(9);
    expect(mods.filter((mod) => mod.required).map((mod) => mod.name)).toEqual(['FS25_Illschwang']);
  });

  it('legge tutti i campi di una voce', () => {
    expect(modNamed('FS25_Illschwang')).toEqual({
      name: 'FS25_Illschwang',
      title: 'Illschwang',
      version: '1.1.0.0',
      required: true,
      hash: 'bd854a3d47f71f79f5af66b3c0063e87',
      isDlc: false,
    });
  });

  it('decodifica le entità una volta sola, nel titolo', () => {
    expect(modNamed('FS25_roofedBunkerSilo')?.title).toBe('Roofed Bunker Silo & Wood Chip Storage');
  });

  it('tiene gli spazi della versione (`1.0.0.0 [RC]`) e non decodifica due volte (D-52)', () => {
    expect(modNamed('FS25_T7_HD_SeriesLUWZ')?.version).toBe('1.0.0.0 [RC]');
  });

  it('riconosce i DLC dal prefisso pdlc_', () => {
    expect(modNamed('pdlc_plainsAndPrairiesPack')?.isDlc).toBe(true);
    expect(modNamed('FS25_Illschwang')?.isDlc).toBe(false);
  });

  it('coincide con le mod del feed dello stesso periodo, per nome e hash (V-4)', () => {
    // L'ordine è diverso (il feed è alfabetico, il salvataggio no): si confrontano le coppie ordinate
    const pairs = (list: readonly { name: string; hash: string | null }[]): string[] =>
      list.map((mod) => `${mod.name} ${mod.hash}`).sort();
    expect(pairs(mods)).toEqual(pairs(parseFeed(FEED).mods));
  });

  it('non riporta nulla del resto del file (soldi, impostazioni): solo le mod (§7 dei requisiti)', () => {
    expect(Object.keys(parseSavegame(SAVEGAME))).toEqual(['mods']);
  });
});

describe('parseSavegame con un salvataggio senza mod', () => {
  it('dà una lista vuota, non un errore', () => {
    expect(parseSavegame('<careerSavegame><settings/></careerSavegame>').mods).toEqual([]);
  });
});

describe('parseSavegame con XML non valido', () => {
  it.each([
    ['un documento vuoto', ''],
    ['una pagina HTML al posto del salvataggio', '<html><body><p>Accesso negato</body></html>'],
    ['un elemento non chiuso', '<careerSavegame><mod modName="a">'],
    ['un tag di chiusura sbagliato', '<careerSavegame></settings>'],
    ['un & che non apre un’entità', '<careerSavegame><mod modName="a & b"/></careerSavegame>'],
  ])('rifiuta %s con INVALID_XML', (_case, xml) => {
    expectError(xml, 'INVALID_XML');
  });

  it('indica la riga dell’errore', () => {
    const message = expectError('<careerSavegame>\n<a>\n</careerSavegame>', 'INVALID_XML').message;
    expect(message).toMatch(/riga 3/);
  });
});

describe('parseSavegame con un formato inatteso', () => {
  const mod = '<mod modName="FS25_X" title="X" version="1.0.0.0" required="false" fileHash="ab"/>';

  it.each([
    ['una radice diversa da <careerSavegame>', '<Server><Mods/></Server>', 'radice'],
    [
      'una mod senza nome',
      `<careerSavegame>${mod.replace('modName="FS25_X"', '')}</careerSavegame>`,
      'modName',
    ],
    [
      'una mod con il nome vuoto',
      `<careerSavegame>${mod.replace('FS25_X', ' ')}</careerSavegame>`,
      'nome vuoto',
    ],
    [
      'una mod senza required',
      `<careerSavegame>${mod.replace(' required="false"', '')}</careerSavegame>`,
      'required',
    ],
    [
      'required non booleano',
      `<careerSavegame>${mod.replace('"false"', '"forse"')}</careerSavegame>`,
      'required',
    ],
    [
      'una mod senza hash',
      `<careerSavegame>${mod.replace(' fileHash="ab"', '')}</careerSavegame>`,
      'fileHash',
    ],
    [
      'una mod senza titolo',
      `<careerSavegame>${mod.replace(' title="X"', '')}</careerSavegame>`,
      'title',
    ],
    [
      'una mod senza versione',
      `<careerSavegame>${mod.replace(' version="1.0.0.0"', '')}</careerSavegame>`,
      'version',
    ],
  ])('rifiuta %s con UNEXPECTED_FORMAT', (_case, xml, field) => {
    expect(expectError(xml, 'UNEXPECTED_FORMAT').message).toContain(field);
  });

  it('non riporta il valore sbagliato nel messaggio', () => {
    const xml = `<careerSavegame>${mod.replace('"false"', '"valore-segreto"')}</careerSavegame>`;
    expect(expectError(xml, 'UNEXPECTED_FORMAT').message).not.toContain('valore-segreto');
  });

  it('non riporta i nomi delle mod nel messaggio di un errore di sintassi (P-06)', () => {
    const xml = '<careerSavegame><mod modName="FS25_Nome" title="Giocatore1"></careerSavegame>';
    const message = parseError(xml).message;
    expect(message).not.toContain('Giocatore1');
    expect(message).not.toContain('FS25_Nome');
  });
});
