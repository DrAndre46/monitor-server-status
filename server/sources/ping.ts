// Ping TCP alla porta di gioco (T-09; R-13, P-04; 02-design.md §4.1, §4.3; D-53).
// Misura solo l'apertura della connessione TCP, senza la risoluzione del nome, poi la chiude subito:
// non si scambia nessun dato con il server di gioco. Se la porta non accetta connessioni (V-7),
// T-10 usa al suo posto il tempo di risposta del feed.
// Gli errori di `node:net` riportano host e porta nel messaggio: qui si tiene solo il codice.

import { createConnection } from 'node:net';
import type { Config } from '../config';

/** Timeout dell'intero ping, risoluzione del nome compresa (§4.1). */
export const PING_TIMEOUT_MS = 2000;

const SAFE_CODE = /^[A-Z][A-Z0-9_]{1,40}$/;

export interface PingResult {
  /** Millisecondi della sola connessione TCP, senza arrotondare: il formato lo decide chi mostra. */
  ms: number;
}

export type PingErrorReason = 'TIMEOUT' | 'REFUSED' | 'NETWORK';

/** Errore tipizzato del ping: T-10 passa al tempo di risposta del feed (R-13). */
export class PingError extends Error {
  readonly reason: PingErrorReason;
  /** Codice dell'errore di rete (es. EHOSTUNREACH), solo per NETWORK e se riconosciuto. */
  readonly code: string | null;

  constructor(reason: PingErrorReason, code: string | null = null) {
    super(pingErrorMessage(reason, code));
    this.name = 'PingError';
    this.reason = reason;
    this.code = code;
  }
}

function pingErrorMessage(reason: PingErrorReason, code: string | null): string {
  switch (reason) {
    case 'TIMEOUT':
      return 'Ping non riuscito: la porta di gioco non ha risposto entro il tempo massimo';
    case 'REFUSED':
      return 'Ping non riuscito: la porta di gioco rifiuta le connessioni TCP';
    case 'NETWORK':
      return `Ping non riuscito: errore di rete${code === null ? '' : ` (${code})`}`;
  }
}

/** Il minimo di `net.Socket` che serve al ping: così i test usano un socket finto. */
export interface PingSocket {
  on(event: 'lookup' | 'connect', listener: () => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  destroy(): void;
}

/** Dipendenze sostituibili nei test: nessun test contatta il server di gioco. */
export interface PingDeps {
  connect?: (options: { host: string; port: number }) => PingSocket;
  now?: () => number;
  timeoutMs?: number;
}

/** Apre e chiude una connessione TCP; in caso di problemi rifiuta sempre con un `PingError`. */
export function pingGame(
  config: Pick<Config, 'gameHost' | 'gamePort'>,
  deps: PingDeps = {},
): Promise<PingResult> {
  const connect = deps.connect ?? createConnection;
  const now = deps.now ?? (() => performance.now());
  return new Promise((resolve, reject) => {
    let socket: PingSocket | undefined;
    let settled = false;
    let start = now();
    // Una sola conclusione: dopo, il socket si chiude e gli eventi successivi si ignorano
    const finish = (outcome: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket?.destroy();
      outcome();
    };
    const timer = setTimeout(
      () => finish(() => reject(new PingError('TIMEOUT'))),
      deps.timeoutMs ?? PING_TIMEOUT_MS,
    );
    try {
      socket = connect({ host: config.gameHost, port: config.gamePort });
    } catch (error) {
      finish(() => reject(toPingError(error)));
      return;
    }
    // `lookup` arriva quando il nome è risolto (con un IP non arriva): il tempo riparte da qui
    socket.on('lookup', () => (start = now()));
    socket.on('connect', () => {
      const ms = now() - start;
      finish(() => resolve({ ms }));
    });
    // `on` e non `once`: un errore tardivo, senza ascoltatori, farebbe cadere la funzione
    socket.on('error', (error) => finish(() => reject(toPingError(error))));
  });
}

function toPingError(error: unknown): PingError {
  const code: unknown =
    typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  if (code === 'ECONNREFUSED') return new PingError('REFUSED');
  return new PingError('NETWORK', typeof code === 'string' && SAFE_CODE.test(code) ? code : null);
}
