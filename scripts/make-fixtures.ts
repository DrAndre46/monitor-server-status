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

/** Funzione pura: campioni in ingresso, fixture in uscita (stessi nomi di file, BOM e fine riga invariati). */
export function buildFixtures(samples: Record<string, string>): Record<string, string> {
  const names = extractPlayerNames(samples);
  const fixtures: Record<string, string> = {};
  for (const [file, text] of Object.entries(samples)) {
    fixtures[file] = anonymize(text, names);
    assertNoNames(fixtures[file], names, file);
  }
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
