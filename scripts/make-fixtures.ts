// Genera i fixture anonimizzati in tests/fixtures/ dai campioni reali in samples/bisecthosting/ (T-03, P-06, D-15).
// Uso: npm run make-fixtures (Node ≥ 22.18 esegue il TypeScript direttamente, senza strumenti in più).
// Non stampa mai i nomi dei giocatori: solo conteggi.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** File dei campioni, in quest'ordine: il feed viene prima, così Giocatore1…N segue l'ordine degli slot. */
export const SAMPLE_FILES = [
  'feed-acceso.xml',
  'careerSavegame.xml',
  'log_2026-10-28_22-19-16.txt',
  'log_2026-10-28_23-54-48.txt',
] as const;

const PLAYER_TEXT = /<Player isUsed="true"[^>]*>([^<]+)<\/Player>/g;
const CONTROLLER_ATTR = /controller="([^"]+)"/g;
// Le tre forme di evento del log; il timestamp iniziale è opzionale come nel tokenizer di design §5.1
const LOG_EVENT =
  /^(?:\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d+ )?(.+?) (?:joined the game|left the game|lost connection to the game)\r?$/gm;

const XML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => XML_ENTITIES[c] ?? c);
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Nomi dei giocatori in ordine di prima comparsa: slot del feed, attributi `controller`, righe evento dei log. */
export function extractPlayerNames(files: Record<string, string>): string[] {
  const names = new Set<string>();
  for (const text of Object.values(files)) {
    for (const re of [PLAYER_TEXT, CONTROLLER_ATTR]) {
      for (const m of text.matchAll(re)) names.add(unescapeXml(m[1] ?? ''));
    }
    for (const m of text.matchAll(LOG_EVENT)) names.add(m[1] ?? '');
  }
  names.delete('');
  return [...names];
}

/**
 * Sostituisce ogni nome con `GiocatoreN`, senza distinguere maiuscole e minuscole e anche dentro altre parole
 * (per esempio nell'autore di una mod), così il nome non resta riconoscibile da nessuna parte.
 * Si parte dai nomi più lunghi, per non spezzare un nome che ne contiene un altro.
 */
export function anonymize(text: string, names: string[]): string {
  const ordered = names
    .map((name, i) => ({ name, label: `Giocatore${i + 1}` }))
    .sort((a, b) => b.name.length - a.name.length);
  let result = text;
  for (const { name, label } of ordered) {
    // Nei file XML e nelle pagine HTML il nome può comparire con le entità (`&amp;`)
    for (const form of new Set([name, escapeXml(name)])) {
      result = result.replace(new RegExp(escapeRegExp(form), 'gi'), label);
    }
  }
  return result;
}

/** Controllo di sicurezza: se un nome sopravvive, ci si ferma senza scrivere nulla. */
export function assertNoNames(text: string, names: string[], file: string): void {
  names.forEach((name, i) => {
    if (text.toLowerCase().includes(name.toLowerCase())) {
      throw new Error(`Il nome #${i + 1} è ancora presente in ${file}: fixture non scritti.`);
    }
  });
}

/** Log più recente: è quello che la pagina ricostruita mostra come «in scrittura». */
export const LOGS_PAGE_SOURCE = 'log_2026-10-28_23-54-48.txt';
export const LOGS_PAGE_FILE = 'logs-page.html';

const LOGS_PAGE_NOTICE = `<!--
  RICOSTRUITO da zero con scripts/make-fixtures.ts: NON è copiato dal server.
  Il campione reale di logs.html non è disponibile, quindi qui c'è solo ciò che 01-requisiti.md §0 descrive:
  modulo con log_type e log_file, il contenitore log_textarea con il log e le entità HTML, e uno script con
  logFile, logActive e logReadOffset. Metodo e azione del modulo, nomi dei pulsanti e il resto del markup
  sono inventati e non vanno presi come il formato vero (P-09). Il log è quello anonimizzato, con fine riga CRLF.
  Delle entità §0 documenta solo &amp; e &lt;: scrivere > come &gt; è un'ipotesi, DA VERIFICARE sulla pagina reale (V-2).
-->`;

/** Entità HTML del testo del log (§0: `&amp;`, `&lt;`); `&gt;` per `>` è un'ipotesi, DA VERIFICARE (V-2). */
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Ricostruisce la pagina dei log attorno a un log già anonimizzato (design §10). */
export function buildLogsPage(logText: string, logFile: string): string {
  // Nella pagina reale il testo ha CRLF e `logReadOffset` coincide con i suoi byte (§0)
  const crlf = logText.replace(/\r?\n/g, '\r\n');
  const offset = Buffer.byteLength(crlf, 'utf8');
  const others = SAMPLE_FILES.filter((f) => f.startsWith('log_') && f !== logFile);
  const option = (file: string, selected: boolean): string =>
    `<option value="${file}"${selected ? ' selected' : ''}>${file}</option>`;
  return [
    '<!doctype html>',
    LOGS_PAGE_NOTICE,
    '<html lang="en">',
    '<head><meta charset="utf-8"><title>Logs</title></head>',
    '<body>',
    '<form method="get" action="logs.html">',
    '<select name="log_type"><option value="Game" selected>Game</option><option value="Server">Server</option><option value="Webserver">Webserver</option></select>',
    `<select name="log_file">${option(logFile, true)}${others.map((f) => option(f, false)).join('')}</select>`,
    '<button type="submit">Select</button>',
    '<button type="submit">Delete</button>',
    '</form>',
    `<div id="log_textarea">${escapeHtml(crlf)}</div>`,
    `<script>var logFile = "${logFile}"; var logActive = 1; var logReadOffset = ${offset};</script>`,
    '</body>',
    '</html>',
    '',
  ].join('\n');
}

/** Funzione pura: campioni in ingresso, fixture in uscita (stessi nomi di file, BOM e fine riga invariati). */
export function buildFixtures(samples: Record<string, string>): Record<string, string> {
  const names = extractPlayerNames(samples);
  const fixtures: Record<string, string> = {};
  for (const [file, text] of Object.entries(samples)) {
    fixtures[file] = anonymize(text, names);
    assertNoNames(fixtures[file], names, file);
  }
  // La pagina nasce dal log già anonimizzato, ma il controllo sui nomi vale anche per lei
  const source = fixtures[LOGS_PAGE_SOURCE];
  if (source === undefined) throw new Error(`Manca ${LOGS_PAGE_SOURCE} tra i campioni.`);
  fixtures[LOGS_PAGE_FILE] = buildLogsPage(source, LOGS_PAGE_SOURCE);
  assertNoNames(fixtures[LOGS_PAGE_FILE], names, LOGS_PAGE_FILE);
  return fixtures;
}

function main(): void {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const samplesDir = join(root, 'samples', 'bisecthosting');
  const fixturesDir = join(root, 'tests', 'fixtures');
  if (!existsSync(samplesDir)) {
    throw new Error('Manca samples/bisecthosting/: chiedi i campioni ad Andrea, non inventarli.');
  }
  const samples: Record<string, string> = {};
  // `toString('utf8')` conserva il BOM; i campioni sono UTF-8 valido, quindi nessun byte cambia
  for (const file of SAMPLE_FILES)
    samples[file] = readFileSync(join(samplesDir, file)).toString('utf8');

  const fixtures = buildFixtures(samples);
  mkdirSync(fixturesDir, { recursive: true });
  for (const [file, text] of Object.entries(fixtures)) {
    writeFileSync(join(fixturesDir, file), text, 'utf8');
    console.log(`${file}: ${Buffer.byteLength(text, 'utf8')} byte`);
  }
  console.log(`Giocatori anonimizzati: ${extractPlayerNames(samples).length}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
