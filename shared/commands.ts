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

// --- Zip dal sito (R-46, D-128) ----------------------------------------------------------------

/**
 * Peso massimo nominale di uno zip caricato dal sito: 1 GiB (D-110). Lo stesso numero lo usano il browser, prima di
 * caricare, il token del Blob e l'inoltro. Il limite vero lo fissa una nuova decisione dopo V-17, quando si
 * conosce la velocità verso GIANTS (260 s di tempo, servono almeno 3,9 MB/s per 1 GiB).
 */
export const MOD_UPLOAD_MAX_BYTES = 1024 ** 3;

/**
 * Secondi che l'inoltro dello zip a GIANTS può durare al massimo (D-128): la funzione del sito ne ha 300 e il resto
 * serve a leggere il Blob, a rileggere l'elenco e a rispondere. Il server li usa come tempo, l'interfaccia li scrive
 * accanto ai secondi trascorsi.
 */
export const MOD_UPLOAD_BUDGET_SEC = 260;

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
// Il percorso del Blob: una cartella per ogni caricamento (l'UUID lo sceglie il browser), poi il nome dello zip
const UPLOAD_PATHNAME = new RegExp(`^mod-upload/(${UUID})/([^/]+)$`);

/** Il percorso con cui il browser carica lo zip sul Blob privato: `mod-upload/<uuid>/<nome>.zip` (D-128). */
export function modUploadPathname(id: string, fileName: string): string {
  return `mod-upload/${id}/${fileName}`;
}

/**
 * Il nome dello zip se `pathname` ha la forma di `modUploadPathname` con un UUID e un nome ammesso
 * (`MOD_FILE_PATTERN`); altrimenti `null`. Lo usano il token e l'inoltro: un percorso diverso non si tocca mai.
 */
export function modUploadFileName(pathname: unknown): string | null {
  if (typeof pathname !== 'string') return null;
  const fileName = UPLOAD_PATHNAME.exec(pathname)?.[2];
  return fileName !== undefined && MOD_FILE_PATTERN.test(fileName) ? fileName : null;
}
