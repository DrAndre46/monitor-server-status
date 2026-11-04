import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FeedParseError, parseFeed, type FeedParseErrorReason } from '../../core/feed/parse-feed';

const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
// `toString('utf8')` conserva il BOM iniziale del feed, come lo restituisce il server
const FEED = readFileSync(join(fixtures, 'feed-acceso.xml')).toString('utf8');

/** Esegue il parser e restituisce l'errore tipizzato; fallisce se il parser non lancia. */
function parseError(xml: string): FeedParseError {
  try {
    parseFeed(xml);
  } catch (error) {
    if (error instanceof FeedParseError) return error;
    throw error;
  }
  throw new Error('il parser non ha lanciato nessun errore');
}

function expectError(xml: string, reason: FeedParseErrorReason): FeedParseError {
  const error = parseError(xml);
  expect(error.reason).toBe(reason);
  // Il messaggio non riporta mai testo del feed, quindi nemmeno i nomi dei giocatori (P-06)
  expect(error.message).not.toMatch(/Giocatore/);
  return error;
}

function modNamed(name: string) {
  const mod = parseFeed(FEED).mods.find((m) => m.name === name);
  expect(mod, `mod ${name} nel fixture`).toBeDefined();
  return mod;
}

describe('parseFeed sul feed acceso', () => {
  const feed = parseFeed(FEED);

  it('legge il fixture anche se inizia con il BOM', () => {
    expect(FEED.charCodeAt(0)).toBe(0xfeff);
    expect(parseFeed(FEED.slice(1))).toEqual(feed);
  });

  it('dà lo stesso risultato con fine riga LF e CRLF', () => {
    expect(FEED).toContain('\r\n');
    expect(parseFeed(FEED.replace(/\r\n/g, '\n'))).toEqual(feed);
  });

  it('legge la partita e gli slot (R-12)', () => {
    expect(feed.server).toEqual({
      name: expect.stringMatching(/\S/),
      mapName: 'Illschwang',
      version: '1.25.0.0',
      slotsUsed: 6,
      slotsTotal: 8,
    });
  });

  it('elenca solo i giocatori connessi, con uptime in minuti e senza coordinate (R-20)', () => {
    expect(feed.players).toEqual([
      { name: 'Giocatore1', isAdmin: false, connectedMinutes: 158 },
      { name: 'Giocatore2', isAdmin: false, connectedMinutes: 138 },
      { name: 'Giocatore3', isAdmin: true, connectedMinutes: 47 },
      { name: 'Giocatore4', isAdmin: false, connectedMinutes: 47 },
      { name: 'Giocatore5', isAdmin: true, connectedMinutes: 32 },
      { name: 'Giocatore6', isAdmin: false, connectedMinutes: 0 },
    ]);
  });

  it('legge 1001 mod attive, di cui 9 DLC pdlc_ (R-30)', () => {
    expect(feed.mods).toHaveLength(1001);
    const dlc = feed.mods.filter((m) => m.isDlc);
    expect(dlc).toHaveLength(9);
    expect(dlc.every((m) => m.name.startsWith('pdlc_'))).toBe(true);
  });

  it('legge tutti i campi di una mod', () => {
    expect(modNamed('FS25_precisionFarming')).toEqual({
      name: 'FS25_precisionFarming',
      title: 'Precision Farming',
      author: 'GIANTS Software',
      version: '1.5.1.0',
      hash: '765b36508a025fc0486191aec4d3e9af',
      isDlc: false,
    });
  });

  it('decodifica le entità XML di titoli e autori', () => {
    expect(modNamed('pdlc_beansAndAlpacasPack')?.title).toBe('Beans & Alpacas Expansion');
    expect(modNamed('FS25_roofedBunkerSilo')?.title).toBe('Roofed Bunker Silo & Wood Chip Storage');
    expect(modNamed('FS25_FD_SDF_6C')?.author).toBe("Farming Dud's - Marcel");
  });

  it('decodifica due volte autore e versione, come nel log e nel salvataggio (D-52)', () => {
    // Nel feed: version="1.0.0.0 [RC&amp;#93;" e author="Andrey.1 &amp;amp; GDM"
    expect(modNamed('FS25_T7_HD_SeriesLUWZ')?.version).toBe('1.0.0.0 [RC]');
    expect(modNamed('FS25_JohnDeere_8RT_2018')?.author).toBe('Andrey.1 & GDM');
    const leftovers = feed.mods.filter((m) =>
      /&(?:#\d+|amp|apos|quot|lt|gt);/.test(m.author + m.version),
    );
    expect(leftovers).toEqual([]);
  });
});

describe('parseFeed senza giocatori connessi', () => {
  it('restituisce zero giocatori con la partita ancora in piedi (R-20, IN_ATTESA di §4.1)', () => {
    // Come nel feed reale con la partita vuota: tutti gli slot liberi hanno solo isUsed="false"
    const xml = FEED.replace(
      /<Player isUsed="true"[^>]*>[^<]*<\/Player>/g,
      '<Player isUsed="false"/>',
    ).replace('numUsed="6"', 'numUsed="0"');
    const feed = parseFeed(xml);
    expect(feed.players).toEqual([]);
    expect(feed.server).toMatchObject({ slotsUsed: 0, slotsTotal: 8 });
    expect(feed.mods).toHaveLength(1001);
  });
});

describe('parseFeed senza partita (ipotesi di D-51, da confermare con V-1 in T-28)', () => {
  it('restituisce server null se name e mapName sono vuoti', () => {
    const xml = FEED.replace(/ mapName="[^"]*"/, ' mapName=""').replace(
      / name="[^"]*"/,
      ' name=""',
    );
    expect(parseFeed(xml)).toEqual({ server: null, players: [], mods: [] });
  });

  it('restituisce server null anche con un <Server> senza attributi', () => {
    expect(parseFeed('<Server/>')).toEqual({ server: null, players: [], mods: [] });
  });
});

describe('parseFeed con XML valido ma poco comune (lettore scritto a mano, D-51)', () => {
  /** Titolo della prima mod di un feed minimo, con `modXml` al posto della voce. */
  function parseMod(modXml: string) {
    const xml =
      '<?xml version="1.0"?><!-- commento --><Server name="Partita" mapName="Mappa" version="1">' +
      `<Slots capacity="2" numUsed="0"/><Mods>${modXml}</Mods></Server>`;
    return parseFeed(xml).mods[0];
  }

  it.each([
    ['apici singoli negli attributi', "<Mod name='a' author='b' version='c' hash='d'>T</Mod>", 'T'],
    [
      'un commento dentro il titolo',
      '<Mod name="a" author="b" version="c" hash="d">Ti<!-- x -->t</Mod>',
      'Tit',
    ],
    [
      'un titolo in CDATA',
      '<Mod name="a" author="b" version="c" hash="d"><![CDATA[A & <B>]]></Mod>',
      'A & <B>',
    ],
    [
      'riferimenti numerici',
      '<Mod name="a" author="b" version="c" hash="d">&#65;&#x42;&#x1F69C;</Mod>',
      'AB🚜',
    ],
    ['un titolo vuoto', '<Mod name="a" author="b" version="c" hash="d"/>', ''],
  ])('legge %s', (_case, modXml, title) => {
    expect(parseMod(modXml)).toMatchObject({ name: 'a', author: 'b', version: 'c', title });
  });

  it('porta a uno spazio un a capo dentro un attributo, come vuole XML', () => {
    expect(parseMod('<Mod name="a" author="b" version="1\n2" hash="d">T</Mod>')?.version).toBe(
      '1 2',
    );
  });

  it("lascia com'è un & che dopo la prima decodifica non apre un'entità (D-52)", () => {
    // Nel feed: author="AT&amp;T" (una sola codifica), quindi dopo la prima decodifica `AT&T`
    expect(parseMod('<Mod name="a" author="AT&amp;T" version="c" hash="d">T</Mod>')?.author).toBe(
      'AT&T',
    );
  });
});

describe('parseFeed con XML non valido', () => {
  it.each([
    ['un feed troncato a metà', FEED.slice(0, FEED.length / 2)],
    ['un feed troncato tra due elementi', FEED.slice(0, FEED.indexOf('<Mods>'))],
    ['una risposta vuota', ''],
    ['un testo che non è XML', 'Service Unavailable'],
    ['una pagina HTML con DOCTYPE', '<!DOCTYPE html><html><body></body></html>'],
    ['un tag di chiusura sbagliato', '<Server><Slots></Server>'],
    ["un & che non apre un'entità", '<Server name="a & b"/>'],
    ["un'entità sconosciuta", '<Server>&nbsp;</Server>'],
    ['un attributo senza virgolette', '<Server name=a/>'],
    ['un attributo ripetuto', '<Server name="a" name="b"/>'],
    ['due elementi radice', '<Server/><Server/>'],
    ['un riferimento numerico al carattere zero', '<Server name="&#0;"/>'],
    ['un riferimento numerico a un surrogato', '<Server name="&#xD800;"/>'],
    ['un riferimento numerico oltre U+10FFFF', '<Server name="&#x110000;"/>'],
  ])('rifiuta %s con INVALID_XML', (_case, xml) => {
    expectError(xml, 'INVALID_XML');
  });

  it("indica la riga dell'errore", () => {
    expect(expectError('<Server>\n<Slots>\n</Server>', 'INVALID_XML').message).toMatch(/riga 3/);
  });
});

describe('parseFeed con un formato inatteso', () => {
  it.each([
    ['una radice diversa da <Server>', '<html><body/></html>', 'radice'],
    ['<Slots> mancante', FEED.replace(/<Slots[\s\S]*?<\/Slots>/, ''), 'Slots'],
    ['<Mods> mancante', FEED.replace(/<Mods>[\s\S]*?<\/Mods>/, ''), 'Mods'],
    ['capacity non numerico', FEED.replace('capacity="8"', 'capacity="otto"'), 'capacity'],
    ['uptime non numerico', FEED.replace('uptime="158"', 'uptime="abc"'), 'uptime'],
    ['isAdmin mancante', FEED.replace(' isAdmin="false" uptime="158"', ' uptime="158"'), 'isAdmin'],
    ['isUsed non booleano', FEED.replace('isUsed="false"', 'isUsed="no"'), 'isUsed'],
    ['una mod senza hash', FEED.replace(' hash="765b36508a025fc0486191aec4d3e9af"', ''), 'hash'],
  ])('rifiuta %s con UNEXPECTED_FORMAT', (_case, xml, field) => {
    expect(expectError(xml, 'UNEXPECTED_FORMAT').message).toContain(field);
  });

  it('non riporta il valore sbagliato nel messaggio', () => {
    const xml = FEED.replace('uptime="158"', 'uptime="valore-segreto"');
    expect(expectError(xml, 'UNEXPECTED_FORMAT').message).not.toContain('valore-segreto');
  });
});
