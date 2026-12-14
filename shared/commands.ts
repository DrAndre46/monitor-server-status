// Quali comandi sono ammessi in ogni stato del server (R-44, D-112; 02-design.md §6.5).
// Una sola tabella per i pulsanti del browser e per il controllo del server: non possono divergere (P-07).
// Solo logica pura, senza I/O: la importano sia Node sia il browser.
import type { ServerState } from './api-types';

export type ServerCommand = 'start' | 'stop' | 'restart';

/** Tabella di R-44: «In avvio» e «Irraggiungibile» non ammettono nessun comando. */
const ALLOWED: Readonly<Record<ServerState, readonly ServerCommand[]>> = {
  FERMA: ['start'],
  IN_ATTESA: ['stop', 'restart'],
  IN_GIOCO: ['stop', 'restart'],
  IN_AVVIO: [],
  IRRAGGIUNGIBILE: [],
};

export function isCommandAllowed(state: ServerState, command: ServerCommand): boolean {
  return ALLOWED[state].includes(command);
}

/** Perché un comando non è ammesso, per il messaggio all'utente; senza dati sensibili (P-04). */
export function commandRefusal(state: ServerState, command: ServerCommand): string {
  switch (state) {
    case 'FERMA':
      return command === 'start' ? '' : 'La partita è già ferma.';
    case 'IN_AVVIO':
      return 'La partita si sta avviando: attendi che sia pronta.';
    case 'IRRAGGIUNGIBILE':
      return 'Il server non risponde: nessun comando inviato.';
    case 'IN_ATTESA':
    case 'IN_GIOCO':
      return command === 'start' ? 'La partita è già avviata.' : '';
  }
}

// --- Mod (R-45, D-109) -------------------------------------------------------------------------

/** Le azioni sulle mod: si fanno solo a partita ferma. */
export type ModAction = 'activate' | 'deactivate' | 'delete';

/** Attiva e Disattiva: al massimo 5 mod per volta (D-109). Elimina ne tocca una. */
export const MAX_MODS_PER_ACTION = 5;

/**
 * Nome del file di una mod: un `.zip` con lettere, cifre, `_`, `-`, `.`; mai `/` né `\`, e non comincia con un
 * punto. Le 1026 mod del campione del 5/12 lo rispettano tutte. La stessa regola vale per il browser e per il
 * server prima di costruire il corpo di un comando (§6.5): i pacchetti DLC (`.dlc`) non passano mai.
 */
export const MOD_FILE_PATTERN = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,115}\.zip$/;

/** Le mod si cambiano solo a partita ferma (R-45). */
export function isModActionAllowed(state: ServerState): boolean {
  return state === 'FERMA';
}

/** Perché le mod non si possono cambiare ora, per il messaggio all'utente; vuoto se si può (P-04). */
export function modActionRefusal(state: ServerState): string {
  switch (state) {
    case 'FERMA':
      return '';
    case 'IN_ATTESA':
    case 'IN_GIOCO':
      return 'Le mod si cambiano a partita ferma: ferma prima la partita.';
    case 'IN_AVVIO':
      return 'La partita si sta avviando: le mod si cambiano a partita ferma.';
    case 'IRRAGGIUNGIBILE':
      return 'Il server non risponde: nessuna modifica alle mod.';
  }
}

// --- Installa da ModHub (R-45, D-120) ---------------------------------------------------------

/**
 * Numero di una mod del catalogo ModHub: lo stesso `mod_id` dei link di farming-simulator.com (V-15). Da 1 a 9
 * cifre, senza zeri davanti. La stessa regola vale per il browser e per il server prima di costruire il corpo del
 * comando `startmoddownload` (§6.5).
 */
export const MODHUB_ID_PATTERN = /^[1-9]\d{0,8}$/;

/** L'edizione del gioco di cui il sito gestisce le mod: il parametro `title` dei link di ModHub. */
const MODHUB_EDITION = 'fs2025';
const MODHUB_HOSTS: ReadonlySet<string> = new Set([
  'farming-simulator.com',
  'www.farming-simulator.com',
]);

/** Perché quello che si è scritto non è una mod di ModHub per FS25. */
export type ModHubInputProblem = 'EMPTY' | 'INVALID' | 'OTHER_SITE' | 'OTHER_EDITION';

export type ModHubInput =
  | { readonly ok: true; readonly id: string }
  | { readonly ok: false; readonly problem: ModHubInputProblem };

/**
 * Ricava il numero della mod da quello che si è incollato: il numero stesso oppure un link di
 * farming-simulator.com con `mod_id=…` (con o senza `https://`). Un altro sito o un'altra edizione (`title`
 * diverso da `fs2025`) si rifiutano: GIANTS accetterebbe l'id, ma sarebbe la mod sbagliata. Non fa I/O.
 */
export function parseModHubInput(text: string): ModHubInput {
  const input = text.trim();
  if (input === '') return { ok: false, problem: 'EMPTY' };
  if (MODHUB_ID_PATTERN.test(input)) return { ok: true, id: input };
  const url = toUrl(input);
  // Senza un punto o senza lettere non è un indirizzo («123abc», «0» che l'URL legge come 0.0.0.0): non è «altro sito»
  if (url === null || !url.hostname.includes('.') || !/[a-z]/i.test(url.hostname)) {
    return { ok: false, problem: 'INVALID' };
  }
  if (!MODHUB_HOSTS.has(url.hostname.toLowerCase())) return { ok: false, problem: 'OTHER_SITE' };
  const edition = url.searchParams.get('title');
  if (edition !== null && edition.toLowerCase() !== MODHUB_EDITION) {
    return { ok: false, problem: 'OTHER_EDITION' };
  }
  const id = url.searchParams.get('mod_id') ?? '';
  return MODHUB_ID_PATTERN.test(id) ? { ok: true, id } : { ok: false, problem: 'INVALID' };
}

// Un indirizzo con o senza schema: «www.farming-simulator.com/…» si incolla spesso senza `https://`
function toUrl(input: string): URL | null {
  if (/\s/.test(input)) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : `https://${input}`);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

/** Il testo per chi ha incollato qualcosa che non va; senza dati sensibili (P-04). */
export function modHubInputMessage(problem: ModHubInputProblem): string {
  switch (problem) {
    case 'EMPTY':
      return 'Incolla il link della mod o il suo numero.';
    case 'INVALID':
      return 'Non trovo il numero della mod: incolla il link di farming-simulator.com o solo il numero.';
    case 'OTHER_SITE':
      return 'Il link deve essere di farming-simulator.com: incolla quello oppure solo il numero.';
    case 'OTHER_EDITION':
      return 'È una mod di un’altra edizione del gioco: qui servono quelle di FS25.';
  }
}
