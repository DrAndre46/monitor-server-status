import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  LOGS_PAGE_FILE,
  LOGS_PAGE_SOURCE,
  SAMPLE_FILES,
  anonymize,
  assertNoNames,
  buildFixtures,
  buildLogsPage,
  extractPlayerNames,
} from '../scripts/make-fixtures';

const here = fileURLToPath(new URL('.', import.meta.url));
const fixturesDir = join(here, 'fixtures');
const samplesDir = join(here, '..', 'samples', 'bisecthosting');
const read = (dir: string, file: string): string => readFileSync(join(dir, file)).toString('utf8');
const MAX_BYTES = 1024 * 1024;

describe('fixture anonimizzati (T-03)', () => {
  it('contengono tutti i file attesi, ciascuno sotto 1 MB', () => {
    for (const file of SAMPLE_FILES) {
      const size = readFileSync(join(fixturesDir, file)).length;
      expect(size, file).toBeGreaterThan(0);
      expect(size, file).toBeLessThan(MAX_BYTES);
    }
  });

  it('feed e savegame conservano il BOM UTF-8 e le fine riga CRLF', () => {
    for (const file of ['feed-acceso.xml', 'careerSavegame.xml']) {
      const bytes = readFileSync(join(fixturesDir, file));
      expect([...bytes.subarray(0, 3)], file).toEqual([0xef, 0xbb, 0xbf]);
      expect(bytes.includes('\r\n'), file).toBe(true);
    }
  });

  it('i log hanno le sole fine riga LF del server e nessun BOM', () => {
    for (const file of SAMPLE_FILES.filter((f) => f.endsWith('.txt'))) {
      const text = read(fixturesDir, file);
      expect(text.includes('\r'), file).toBe(false);
      expect(text.charCodeAt(0), file).not.toBe(0xfeff);
    }
  });

  it('nelle righe evento del log e negli slot del feed ci sono solo nomi Giocatore<N>', () => {
    const event =
      /^(?:\d{4}-\d{2}-\d{2} [\d:.]+ )?(.+?) (?:joined the game|left the game|lost connection to the game)$/gm;
    for (const file of SAMPLE_FILES.filter((f) => f.endsWith('.txt'))) {
      const names = [...read(fixturesDir, file).matchAll(event)].map((m) => m[1]);
      expect(names.length, file).toBeGreaterThan(0);
      for (const name of names) expect(name, file).toMatch(/^Giocatore\d+$/);
    }
    const feed = read(fixturesDir, 'feed-acceso.xml');
    const slots = [...feed.matchAll(/<Player isUsed="true"[^>]*>([^<]+)<\/Player>/g)].map(
      (m) => m[1],
    );
    expect(slots).toHaveLength(6);
    for (const name of slots) expect(name).toMatch(/^Giocatore\d+$/);
  });

  // Nel form di avvio della pagina GIANTS (T-50, V-14) esistono i campi `admin_password` e `game_password`:
  // il loro nome e la loro etichetta sono struttura della pagina, non segreti. Si tolgono prima del controllo
  // e se ne verifica a parte il valore, che deve essere uno dei finti
  const PAGE_STRUCTURE = /name="(?:admin|game)_password"|Administrator Password|Game Password/g;
  const FAKE_FORM_VALUES = ['Partita di prova', 'finta-admin-1', 'finta-gioco-2'];

  it('non contengono token, password né indirizzi http(s) (P-04)', () => {
    for (const file of readdirSync(fixturesDir)) {
      expect(read(fixturesDir, file).replace(PAGE_STRUCTURE, ''), file).not.toMatch(
        /token=|password|passwd|code=|https?:\/\//i,
      );
    }
  });

  it('nome e password della partita nel form di avvio hanno solo valori finti', () => {
    const page = read(fixturesDir, 'game-page-stopped.html');
    const found = [
      ...page.matchAll(/name="(?:game_name|admin_password|game_password)" value="([^"]*)"/g),
    ];
    expect(found.map((match) => match[1])).toEqual(FAKE_FORM_VALUES);
  });
});

// Si salta se `samples/` manca (CI, nuove chat): i campioni reali non stanno in git (P-06).
describe.skipIf(!existsSync(samplesDir))('fixture contro i campioni reali (serve samples/)', () => {
  // Estrazione scritta qui di nuovo, senza usare lo script: se lo script sbaglia, il test se ne accorge.
  const realNames = (): string[] => {
    const found = new Set<string>();
    const feed = read(samplesDir, 'feed-acceso.xml');
    for (const m of feed.matchAll(/<Player isUsed="true"[^>]*>([^<]+)<\/Player>/g))
      found.add(m[1] ?? '');
    for (const m of feed.matchAll(/controller="([^"]+)"/g)) found.add(m[1] ?? '');
    for (const file of SAMPLE_FILES.filter((f) => f.endsWith('.txt'))) {
      const events =
        /^(?:\d{4}-\d{2}-\d{2} [\d:.]+ )?(.+?) (?:joined the game|left the game|lost connection to the game)\r?$/gm;
      for (const m of read(samplesDir, file).matchAll(events)) found.add(m[1] ?? '');
    }
    return [...found].filter((n) => n.length > 0);
  };

  it('nessun nome presente nei campioni compare nei fixture, nemmeno con altre maiuscole', () => {
    const names = realNames();
    expect(names.length).toBeGreaterThanOrEqual(5);
    // Se l'estrazione includesse il timestamp il controllo passerebbe a vuoto
    for (const name of names) expect(name).not.toMatch(/^\d{4}-\d{2}-\d{2}/);
    for (const file of readdirSync(fixturesDir)) {
      const text = read(fixturesDir, file).toLowerCase();
      names.forEach((name, i) => {
        // L'indice basta a trovare il nome senza stamparlo in chiaro
        expect(text.includes(name.toLowerCase()), `nome #${i + 1} in ${file}`).toBe(false);
      });
    }
  });

  it('rigenerando dai campioni si ottengono esattamente i fixture in git', () => {
    const samples: Record<string, string> = {};
    for (const file of SAMPLE_FILES) samples[file] = read(samplesDir, file);
    const fixtures = buildFixtures(samples);
    for (const file of SAMPLE_FILES)
      expect(read(fixturesDir, file) === fixtures[file], file).toBe(true);
  });
});

describe('logs-page.html ricostruita', () => {
  const page = read(fixturesDir, LOGS_PAGE_FILE);
  const textarea = /<div id="log_textarea">([\s\S]*?)<\/div>/.exec(page)?.[1] ?? '';
  const decode = (t: string): string =>
    t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

  it('dichiara in un commento di essere ricostruita e non copiata dal server', () => {
    expect(page).toMatch(/<!--[\s\S]*RICOSTRUITO[\s\S]*NON è copiato dal server[\s\S]*-->/);
  });

  it('ha il modulo con log_type e log_file', () => {
    expect(page).toMatch(/<form[^>]*>[\s\S]*name="log_type"[\s\S]*name="log_file"[\s\S]*<\/form>/);
    expect(page).toContain('<option value="Game" selected>');
  });

  it('il testo del log nel div, una volta decodificate le entità, è il log anonimizzato con CRLF', () => {
    const log = read(fixturesDir, LOGS_PAGE_SOURCE).replace(/\n/g, '\r\n');
    expect(decode(textarea) === log).toBe(true);
    // Il log ha `&` e `>`: nel contenitore devono essere entità e nessun `<` può restare grezzo
    expect(textarea).toContain('&amp;');
    expect(textarea).toContain('&gt;');
    expect(textarea).not.toMatch(/[<>]|&(?!amp;|lt;|gt;)/);
  });

  it('lo script dichiara logFile, logActive e logReadOffset uguale ai byte del testo', () => {
    const script = /<script>([\s\S]*?)<\/script>/.exec(page)?.[1] ?? '';
    expect(script).toContain(`var logFile = "${LOGS_PAGE_SOURCE}"`);
    expect(script).toContain('var logActive = 1');
    const offset = Number(/var logReadOffset = (\d+)/.exec(script)?.[1]);
    expect(offset).toBe(Buffer.byteLength(decode(textarea), 'utf8'));
  });

  it('buildLogsPage codifica & e < nel testo e conta i byte dopo il CRLF', () => {
    const out = buildLogsPage('a & b <c>\nx', 'log_2026-10-28_23-54-48.txt');
    expect(out).toContain('<div id="log_textarea">a &amp; b &lt;c&gt;\r\nx</div>');
    expect(out).toContain('var logReadOffset = 12;');
  });
});

describe('anonymize (funzioni dello script)', () => {
  it('sostituisce senza distinguere maiuscole e anche dentro altre parole', () => {
    expect(anonymize('Mario e MARIOmods', ['mario'])).toBe('Giocatore1 e Giocatore1mods');
  });

  it('sostituisce prima il nome più lungo, se ne contiene un altro', () => {
    expect(anonymize('Luca Rossi, Luca', ['Luca', 'Luca Rossi'])).toBe('Giocatore2, Giocatore1');
  });

  it('sostituisce anche la forma con le entità XML', () => {
    expect(anonymize('<Player>Ana &amp; Bo</Player>', ['Ana & Bo'])).toBe(
      '<Player>Giocatore1</Player>',
    );
  });

  it('estrae i nomi da slot, controller e righe evento, in ordine di comparsa', () => {
    const files = {
      'feed.xml': '<Player isUsed="true" uptime="1">Zeta</Player><Vehicle controller="Alfa"/>',
      'log.txt':
        '2026-10-28 22:22:37.029 Beta joined the game\n2026-10-28 22:23:00.000 Zeta left the game\n',
    };
    expect(extractPlayerNames(files)).toEqual(['Zeta', 'Alfa', 'Beta']);
  });

  it('assertNoNames si ferma se un nome sopravvive, senza scriverlo nell’errore', () => {
    expect(() => assertNoNames('ciao Mario', ['mario'], 'x.txt')).toThrow(/#1/);
    expect(() => assertNoNames('ciao Mario', ['mario'], 'x.txt')).not.toThrow(/mario/i);
  });
});
