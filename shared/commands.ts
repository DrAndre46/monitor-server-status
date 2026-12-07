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
