// Stato del server a partire da feed e ping (T-10; R-10, R-11, R-12, R-13, R-20; 02-design.md §4).
// Funzione pura, senza I/O: esiti di feed e ping e ora del controllo arrivano da api/status.ts.
// Fino a T-28 il log non si legge: un feed senza partita dà FERMA, senza note (D-54).

import type { ServerState, StatusResponse } from '../../shared/api-types';
import type { ParsedFeed } from '../feed/parse-feed';

/**
 * Esito della lettura del feed. Gli errori che non sono uno stato del server (502 e 500, D-54)
 * li gestisce chi chiama: qui arrivano solo un feed letto o un feed che non risponde.
 */
export type FeedOutcome =
  { kind: 'ok'; feed: ParsedFeed; responseMs: number } | { kind: 'unreachable' };

export interface StatusInput {
  feed: FeedOutcome;
  /** Millisecondi del ping TCP; `null` se la porta di gioco non ha risposto (R-13, V-7). */
  tcpPingMs: number | null;
  checkedAt: Date;
  /** I comandi del server sono attivi solo in Production (R-44, D-112): lo decide chi chiama, qui non c'è l'env. */
  commandsEnabled: boolean;
}

/** Nota dello stato IN_ATTESA: con «Pause Game If Empty» il tempo di gioco è fermo (R-10). */
export const NOTE_GAME_PAUSED = 'Tempo di gioco in pausa: nessun giocatore';
/** Nota di IRRAGGIUNGIBILE quando il TCP risponde ma il feed no (§4.4). */
export const NOTE_WEB_DOWN = "La macchina risponde, l'interfaccia web no";

/** Dati della partita di `StatusResponse`, che dipendono solo dal feed. */
type GameFields = Pick<StatusResponse, 'state' | 'server' | 'players' | 'activeModCount' | 'notes'>;

export function deriveStatus(input: StatusInput): StatusResponse {
  const { feed, tcpPingMs, checkedAt, commandsEnabled } = input;
  return {
    checkedAt: checkedAt.toISOString(),
    commandsEnabled,
    ...gameFields(feed, tcpPingMs),
    ping: pingOf(feed, tcpPingMs),
    // Avvio e «acceso da» vengono dal log, che si legge solo da T-28 in poi (§4.1, §4.3)
    startup: null,
    runningSince: null,
  };
}

function gameFields(feed: FeedOutcome, tcpPingMs: number | null): GameFields {
  if (feed.kind === 'unreachable') {
    const notes = tcpPingMs === null ? [] : [NOTE_WEB_DOWN];
    return withoutGame('IRRAGGIUNGIBILE', notes);
  }
  const { server, players, mods } = feed.feed;
  // §4.1, passo 4: feed senza partita; FERMA provvisoria finché T-28 non legge il log (D-54)
  if (server === null) return withoutGame('FERMA', []);
  // Lo stato segue `numUsed` del feed, come in §4.1, e non il numero di giocatori elencati
  const playing = server.slotsUsed >= 1;
  return {
    state: playing ? 'IN_GIOCO' : 'IN_ATTESA',
    server,
    players,
    activeModCount: mods.length, // mod del salvataggio, DLC compresi (R-30)
    notes: playing ? [] : [NOTE_GAME_PAUSED],
  };
}

function withoutGame(state: ServerState, notes: string[]): GameFields {
  return { state, server: null, players: [], activeModCount: null, notes };
}

// Il TCP è la misura preferita; se la porta non risponde si usa il tempo del feed (R-13, §4.3)
function pingOf(feed: FeedOutcome, tcpPingMs: number | null): StatusResponse['ping'] {
  if (tcpPingMs !== null) return { ms: tcpPingMs, method: 'tcp' };
  if (feed.kind === 'ok') return { ms: feed.responseMs, method: 'feed' };
  return null;
}
