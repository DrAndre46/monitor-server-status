// Catalogo ModHub nella pagina Mod di GIANTS (T-52; R-45, D-120). Si prova sul catalogo finto (struttura della
// pagina vera del 5/12, nomi inventati) e su varianti rotte. Se `samples/mods.html` c'è (la pagina vera, fuori da
// git) si prova anche quella: nei campioni non ci sono password nella pagina Mod.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ModHubCatalogParseError,
  parseModHubCatalog,
} from '../../core/giants/parse-modhub-catalog';
import { parseModsPage } from '../../core/giants/parse-mods-page';
import { MODHUB_ID_PATTERN } from '../../shared/commands';
import { MODS_PAGE } from '../support/mods-page';
import {
  CATEGORIES,
  CATALOG_ROWS,
  catalogRow,
  catalogSection,
  withCatalog,
} from '../support/modhub-catalog';

const samples = fileURLToPath(new URL('../../samples', import.meta.url));

function parseError(html: string): ModHubCatalogParseError {
  try {
    parseModHubCatalog(html);
  } catch (error) {
    if (error instanceof ModHubCatalogParseError) return error;
    throw error;
  }
  throw new Error('La pagina doveva essere rifiutata.');
}

describe('parseModHubCatalog sul catalogo finto', () => {
  const catalog = parseModHubCatalog(withCatalog());

  it('legge le tre mod nell’ordine della pagina, con id, file, titolo, versione, autore e peso', () => {
    expect(catalog.entries.map((entry) => entry.id)).toEqual(['366198', '372670', '378104']);
    expect(catalog.entries[0]).toEqual({
      id: '366198',
      file: 'FS25_OrionFinta.zip',
      title: 'Orion Finta',
      version: '1.0.0.0',
      author: 'Autore Finto',
      size: '16.07 MB',
      deps: [],
    });
    expect(catalog.entries[2]?.version).toBe('2.1.0.0');
  });

  it('decodifica le entità e legge i nomi delle «Deps» dall’attributo title, non dal numero della cella', () => {
    const station = catalog.entries[1];
    expect(station?.author).toBe('Rossi & Bianchi');
    // La cella mostra «2» (quante sono): i nomi stanno nel title
    expect(station?.deps).toEqual(['Precision Farming', 'Altra Mod']);
  });

  it('legge la posizione «1-3 of 5058» e le dodici categorie con il loro numero', () => {
    expect(catalog).toMatchObject({ from: 1, to: 3, total: 5058 });
    expect(catalog.categories).toEqual(CATEGORIES.map(([id, label]) => ({ id, label })));
  });

  it('non legge le righe delle mod installate né il caricamento degli zip', () => {
    // L'elenco delle mod installate ha righe uguali: nessuna deve finire nel catalogo
    expect(parseModsPage(MODS_PAGE).mods.length).toBeGreaterThan(0);
    expect(catalog.entries.map((entry) => entry.file)).not.toContain('FS25_ExampleHouse.zip');
  });

  it('rifiuta il catalogo minimo del fixture di T-51: ha una riga e non ha né posizione né categorie', () => {
    // Non è un catalogo valido per T-52: lo parse non deve inventare ciò che la pagina non dice (P-09)
    expect(parseError(MODS_PAGE).reason).toBe('UNEXPECTED_PAGE');
  });

  it('una pagina senza mod (0-0 of 0) è un catalogo vuoto, non un errore', () => {
    const empty = parseModHubCatalog(withCatalog(MODS_PAGE, [], { from: 0, to: 0, total: 0 }));
    expect(empty.entries).toEqual([]);
    expect(empty.total).toBe(0);
  });
});

describe('parseModHubCatalog su pagine rotte', () => {
  it('riconosce la pagina di accesso al posto della pagina Mod', () => {
    const login = '<form><input type="password" name="password"></form>';
    expect(parseError(login).reason).toBe('LOGIN_PAGE');
  });

  it('una pagina senza la sezione del catalogo ha un motivo suo, NO_CATALOG (D-123)', () => {
    const error = parseError('<html><body>niente</body></html>');
    expect(error.reason).toBe('NO_CATALOG');
    expect(error.detail).toBe('manca il catalogo');
  });

  it('con la sezione ma senza la forma attesa il motivo è UNEXPECTED_PAGE, con il dettaglio fisso', () => {
    const page = withCatalog();
    const error = parseError(page.replace(/<span>[^<]*of[^<]*<\/span>/, ''));
    expect(error.reason).toBe('UNEXPECTED_PAGE');
    expect(error.detail).toContain('posizione');
    expect(error.detail).not.toContain('<');
    // Solo numeri: le righe e le categorie della sezione e i suoi kB, per capire cosa c'è senza vedere la pagina
    expect(error.detail).toMatch(/; 3 righe, 12 categorie, \d+ kB$/);
  });

  it('senza la posizione e senza righe il dettaglio dice 0 righe', () => {
    const page = withCatalog(MODS_PAGE, []).replace(/<span>[^<]*of[^<]*<\/span>/, '');
    expect(parseError(page).detail).toMatch(/; 0 righe, 12 categorie, \d+ kB$/);
  });

  it('rifiuta un catalogo senza la posizione o senza categorie', () => {
    const page = withCatalog();
    expect(parseError(page.replace(/<span>[^<]*of[^<]*<\/span>/, '')).message).toContain(
      'posizione',
    );
    expect(
      parseError(page.replace(/<option id="optionCategory[^>]*>[^<]*<\/option>/g, '')).message,
    ).toContain('categorie');
  });

  it('rifiuta una categoria con il numero dell’id diverso da quello del valore', () => {
    const page = withCatalog().replace('optionCategory3" value="3"', 'optionCategory3" value="4"');
    expect(parseError(page).message).toContain('incoerente');
  });

  it('salta una riga senza pulsante Install o con un id fuori forma, e tiene le altre', () => {
    const [first, second, third] = CATALOG_ROWS;
    if (first === undefined || second === undefined || third === undefined)
      throw new Error('righe');
    const noButton = catalogRow(first).replace(
      /<button[^>]*name="startmoddownload"[^>]*>/,
      '<button>',
    );
    const badId = catalogRow({ ...second, id: '12ab' });
    const page = catalogSection([noButton, badId, catalogRow(third)], {
      from: 1,
      to: 3,
      total: 3,
    });
    const catalog = parseModHubCatalog(
      `${MODS_PAGE.slice(0, MODS_PAGE.indexOf('<h2 id="newMods">'))}${page}`,
    );
    expect(catalog.entries.map((entry) => entry.id)).toEqual(['378104']);
  });

  it('rifiuta una pagina che dice «da 1 a 3» e non ha nessuna riga: non è vuota, non si è letta', () => {
    const page = withCatalog(MODS_PAGE, [], { from: 1, to: 3, total: 5058 });
    expect(parseError(page).message).toContain('nessuna riga');
  });
});

describe.skipIf(!existsSync(join(samples, 'mods.html')))(
  'la pagina Mod vera (samples/mods.html)',
  () => {
    it('dà 250 mod con id validi, 12 categorie e «1-250 of 5058»', () => {
      const catalog = parseModHubCatalog(readFileSync(join(samples, 'mods.html'), 'utf8'));
      expect(catalog.entries).toHaveLength(250);
      expect(catalog).toMatchObject({ from: 1, to: 250, total: 5058 });
      expect(catalog.categories).toHaveLength(12);
      expect(catalog.entries.every((entry) => MODHUB_ID_PATTERN.test(entry.id))).toBe(true);
      expect(new Set(catalog.entries.map((entry) => entry.id)).size).toBe(250);
      // Ogni mod ha un file, un titolo e un peso; una sola ha «Deps» nel campione
      expect(
        catalog.entries.every((entry) => entry.file.endsWith('.zip') && entry.title !== ''),
      ).toBe(true);
      expect(catalog.entries.filter((entry) => entry.deps.length > 0)).toHaveLength(1);
    });

    it('l’elenco delle mod installate non cambia e non include le righe del catalogo', () => {
      const page = parseModsPage(readFileSync(join(samples, 'mods.html'), 'utf8'));
      expect(page.mods).toHaveLength(1026);
    });
  },
);

describe('parseModHubCatalog con la sezione vuota: il motivo dice cosa c’è al posto del catalogo (D-123)', () => {
  // Come la pagina vera del 16/12: «New Mods» senza categorie, senza righe e senza posizione
  const emptyWith = (inner: string): string =>
    `<html><body><h2 id="newMods">New Mods</h2>${inner}<a name="modUpload"></a></body></html>`;

  it('conta i tag e riporta il testo visibile, senza script né stili', () => {
    const error = parseError(
      emptyWith(
        '<div class="x"><p>ModHub is currently not available.</p></div><script>var a = 1;</script><style>.x{}</style>',
      ),
    );
    expect(error.reason).toBe('UNEXPECTED_PAGE');
    expect(error.detail).toContain('0 righe, 0 categorie');
    expect(error.detail).toContain('tag: div 1, a 0, form 0, script 1, select 0, table 0');
    expect(error.detail).toContain('testo: «New Mods ModHub is currently not available.»');
    expect(error.detail).not.toContain('var a');
    expect(error.detail).not.toContain('.x{}');
  });

  it('mette «…» al posto di indirizzi IP e di parole lunghe come codici, e toglie i simboli', () => {
    const error = parseError(
      emptyWith(
        '<p>Errore 192.168.10.20:8080 codice abcdefghijklmnopqrstuvwxyz0123 percorso /a/b?x=1&amp;y=2 {ok}</p>',
      ),
    );
    expect(error.detail).toContain('testo: «New Mods Errore … codice … percorso a b?x 1 y 2 ok»');
    expect(error.detail).not.toContain('192.168');
    expect(error.detail).not.toContain('abcdefghij');
  });

  it('taglia il testo a 160 caratteri', () => {
    const error = parseError(emptyWith(`<p>${'parola '.repeat(100)}</p>`));
    const excerpt = /testo: «([^»]*)»/.exec(error.detail)?.[1] ?? '';
    expect(excerpt.length).toBeLessThanOrEqual(160);
    expect(excerpt.length).toBeGreaterThan(100);
  });

  it('senza testo dice «nessun testo»', () => {
    const empty = `<html><body><h2 id="newMods"></h2><a name="modUpload"></a></body></html>`;
    expect(parseError(empty).detail).toContain('testo: «nessun testo»');
  });

  it('con righe o categorie nella sezione non riporta il testo: solo i numeri', () => {
    const page = withCatalog().replace(/<span>[^<]*of[^<]*<\/span>/, '');
    expect(parseError(page).detail).not.toContain('testo:');
  });
});

describe('parseModHubCatalog quando GIANTS scrive che non ci sono mod (D-125)', () => {
  // La sezione della pagina vera del 16/12: titolo, testo di GIANTS e lo script di navigazione, 1 kB
  const script =
    '<script type="text/javascript">function navigateCategory(c, p) { return c + p; }</script>';
  const noMods = (inner: string): string =>
    `<html><body><h2 id="newMods">New Mods</h2>${inner}<a name="modUpload"></a></body></html>`;

  it('«No new mods are available at the moment» è un catalogo vuoto per GIANTS, motivo EMPTY_CATALOG', () => {
    const error = parseError(
      noMods(`<div class="row column">No new mods are available at the moment</div>${script}`),
    );
    expect(error.reason).toBe('EMPTY_CATALOG');
    expect(error.detail).toBe('GIANTS scrive che non ci sono mod nel catalogo');
  });

  it('riconosce la frase anche con altre maiuscole, tra altri tag e con spazi in più', () => {
    const error = parseError(noMods('<p>  <b>NO NEW MODS</b> are\n available at the moment </p>'));
    expect(error.reason).toBe('EMPTY_CATALOG');
    const same = parseError(noMods('<p>no new mods are   available now</p>'));
    expect(same.reason).toBe('EMPTY_CATALOG');
  });

  it('la frase dentro uno script non conta: il testo visibile è quello che GIANTS scrive', () => {
    const error = parseError(
      noMods('<script>var m = "No new mods are available";</script><p>Altro</p>'),
    );
    expect(error.reason).toBe('UNEXPECTED_PAGE');
    expect(error.detail).toContain('testo: «New Mods Altro»');
  });

  it('con la posizione e le righe la frase non cambia nulla: il catalogo si legge', () => {
    const page = withCatalog().replace(
      '<h2 id="newMods">',
      '<h2 id="newMods">No new mods are available',
    );
    expect(parseModHubCatalog(page).entries.length).toBeGreaterThan(0);
  });
});
