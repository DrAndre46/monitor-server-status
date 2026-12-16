// Pagina Mod di GIANTS: elenco delle mod, attive e non, con i blocchi per dipendenza (T-51; R-45).
// Si prova sul fixture (struttura della pagina vera del 5/12, nomi inventati) e su varianti rotte. Se `samples/mods.html`
// c'è (la pagina vera, fuori da git) si prova anche quella: nei campioni non ci sono password nella pagina Mod.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ModsPageParseError, parseModsPage } from '../../core/giants/parse-mods-page';
import { MODS_PAGE, removeMod, setActive, setOnline } from '../support/mods-page';

const samples = fileURLToPath(new URL('../../samples', import.meta.url));

function parseError(html: string): ModsPageParseError {
  try {
    parseModsPage(html);
  } catch (error) {
    if (error instanceof ModsPageParseError) return error;
    throw error;
  }
  throw new Error('La pagina doveva essere rifiutata.');
}

describe('parseModsPage sul fixture', () => {
  const page = parseModsPage(MODS_PAGE);
  const byFile = new Map(page.mods.map((mod) => [mod.file, mod]));

  it('legge le cinque mod nell’ordine della pagina e conta il DLC senza metterlo nell’elenco', () => {
    expect(page.mods.map((mod) => mod.file)).toEqual([
      'FS25_ExampleHouse.zip',
      'FS25_ExampleWarrior.zip',
      'FS25_ExampleSilver.zip',
      'FS25_ExampleStation.zip',
      'FS25_ExampleSilo.zip',
    ]);
    expect(page.dlcCount).toBe(1);
  });

  it('legge anche il DLC, con il nome del feed (pdlc_ più il file senza .dlc), titolo, autore e versione (D-124)', () => {
    expect(page.dlcs).toEqual([
      {
        name: 'pdlc_beansAndAlpacasPack',
        title: 'Beans & Alpacas Expansion',
        version: '1.1.1.0',
        author: 'GIANTS Software',
        active: true,
      },
    ]);
  });

  it('un DLC non attivo lo dice, e una riga senza link né file .dlc conta ma non entra in dlcs', () => {
    const off = parseModsPage(setActive(MODS_PAGE, 'beansAndAlpacasPack.dlc', false));
    expect(off.dlcs.map((dlc) => dlc.active)).toEqual([false]);
    const odd = parseModsPage(
      MODS_PAGE.replaceAll('beansAndAlpacasPack.dlc', 'beansAndAlpacasPack.altro'),
    );
    expect(odd.dlcCount).toBe(1);
    expect(odd.dlcs).toEqual([]);
  });

  it('non legge il catalogo di ModHub dopo il primo form, né «Scarica tutte» e la quota di spazio', () => {
    expect(MODS_PAGE).toContain('id="newMods"');
    // Il catalogo ha righe con la stessa classe e anche link di scarico: nessuna deve entrare
    expect(page.mods).toHaveLength(5);
  });

  it('dice che la partita è ferma con l’indicatore OFFLINE e accesa con ONLINE', () => {
    expect(page.serverOnline).toBe(false);
    expect(parseModsPage(setOnline(MODS_PAGE)).serverOnline).toBe(true);
  });

  it('distingue attive e non attive dalla cella Active', () => {
    expect(byFile.get('FS25_ExampleHouse.zip')?.active).toBe(true);
    expect(byFile.get('FS25_ExampleSilver.zip')?.active).toBe(false);
  });

  it('legge titolo, versione, autore, dimensione, ModHub e problemi', () => {
    const house = byFile.get('FS25_ExampleHouse.zip');
    expect(house).toMatchObject({ modHub: false, issues: 0 });
    expect(house?.title).not.toBe('');
    expect(house?.version).toMatch(/^\d+(\.\d+)+$/);
    expect(house?.author).not.toBe('');
    expect(house?.size).toMatch(/^[\d.]+ [KMG]B$/);
    expect(byFile.get('FS25_ExampleWarrior.zip')?.issues).toBeGreaterThan(0);
  });

  it('neededBy è null con il pulsante di eliminazione e dice chi la richiede quando GIANTS lo toglie', () => {
    expect(byFile.get('FS25_ExampleHouse.zip')?.neededBy).toBeNull();
    expect(byFile.get('FS25_ExampleSilver.zip')?.neededBy).toBeNull();
    expect(byFile.get('FS25_ExampleStation.zip')?.neededBy).toEqual(['FS25_ExampleMap.zip']);
    expect(byFile.get('FS25_ExampleSilo.zip')?.neededBy).toEqual([
      'FS25_ExampleMap.zip',
      'FS25_ExampleWall.zip',
    ]);
  });

  it('segue lo stato dopo un’azione: attiva, disattiva, elimina', () => {
    const activated = parseModsPage(setActive(MODS_PAGE, 'FS25_ExampleSilver.zip', true));
    expect(activated.mods.find((mod) => mod.file === 'FS25_ExampleSilver.zip')?.active).toBe(true);
    const deactivated = parseModsPage(setActive(MODS_PAGE, 'FS25_ExampleHouse.zip', false));
    expect(deactivated.mods.find((mod) => mod.file === 'FS25_ExampleHouse.zip')?.active).toBe(
      false,
    );
    const deleted = parseModsPage(removeMod(MODS_PAGE, 'FS25_ExampleSilver.zip'));
    expect(deleted.mods.map((mod) => mod.file)).not.toContain('FS25_ExampleSilver.zip');
    expect(deleted.mods).toHaveLength(4);
  });
});

describe('parseModsPage rifiuta le pagine che non sono quella attesa', () => {
  it('la pagina di accesso: sessione non valida', () => {
    const login =
      '<html><body><form method="post"><input type="text" name="username">' +
      '<input type="password" name="password"></form></body></html>';
    expect(parseError(login).reason).toBe('LOGIN_PAGE');
  });

  it.each([
    [
      'senza l’indicatore di stato',
      MODS_PAGE.replace(/<div class="status-indicator [a-z]+">/, '<div>'),
    ],
    ['senza la tabella delle mod', MODS_PAGE.replace('<h2>Mods</h2>', '<h2>Altro</h2>')],
    ['senza nessuna mod', MODS_PAGE.split('<div class="container-row grid-row">')[0] ?? ''],
    [
      'con la cella Active illeggibile',
      MODS_PAGE.replace(/(<b>Active<\/b><\/div>\s*<div[^>]*>)Yes/, '$1Forse'),
    ],
    [
      'con un nome di file con una barra',
      MODS_PAGE.replace('href="mods/FS25_ExampleHouse.zip"', 'href="mods/a/b.zip"'),
    ],
  ])('%s', (_label, html) => {
    expect(parseError(html).reason).toBe('UNEXPECTED_PAGE');
  });

  it('un blocco senza la frase di GIANTS vale «bloccata, non si sa da chi»', () => {
    const html = MODS_PAGE.replace(
      /<span title="This mod cannot be deleted because active mods depend on it:[^"]*">/g,
      '<span title="Altro motivo">',
    );
    const station = parseModsPage(html).mods.find((mod) => mod.file === 'FS25_ExampleStation.zip');
    expect(station?.neededBy).toEqual([]);
  });

  it('i messaggi d’errore non riportano il contenuto della pagina', () => {
    expect(parseError(MODS_PAGE.replace('<h2>Mods</h2>', '')).message).not.toContain('Example');
  });
});

describe.skipIf(!existsSync(join(samples, 'mods.html')))(
  'la pagina Mod vera (samples/mods.html)',
  () => {
    it('legge 1026 mod (994 attive, 72 bloccate) e scarta il catalogo di ModHub', () => {
      const page = parseModsPage(readFileSync(join(samples, 'mods.html'), 'utf8'));
      expect(page.serverOnline).toBe(false);
      expect(page.mods).toHaveLength(1026);
      expect(page.mods.filter((mod) => mod.active)).toHaveLength(994);
      expect(page.mods.filter((mod) => mod.neededBy !== null)).toHaveLength(72);
      expect(page.dlcCount).toBe(11);
      // I nomi sono quelli `pdlc_` del feed e del salvataggio; i DLC non posseduti (in corsivo) sono spenti (D-124)
      expect(page.dlcs).toHaveLength(11);
      expect(page.dlcs.every((dlc) => /^pdlc_[A-Za-z0-9]+$/.test(dlc.name))).toBe(true);
      expect(page.dlcs.filter((dlc) => dlc.active)).toHaveLength(7);
      // Nessun nome strano: tutti `.zip` con i soli caratteri ammessi
      expect(page.mods.every((mod) => /^[A-Za-z0-9_][A-Za-z0-9_.-]*\.zip$/.test(mod.file))).toBe(
        true,
      );
    });
  },
);
