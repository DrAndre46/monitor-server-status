// Flusso comune dei comandi Ferma e Riavvia (T-49; R-44, P-12; D-108, D-112; 02-design.md §6.5).
// Le due API (`api/server/stop.ts`, `api/server/restart.ts`) chiamano solo `handleCommand`.
// Ordine: protezioni (`guards.ts`) → stato riletto dal feed → login admin → comando.
// Ogni richiesta che arriva a GIANTS apre l'attesa di 60 s, anche se poi fallisce (come D-81).
// Nessun tentativo automatico dopo un errore (D-112). Password e cookie non escono mai: il client dà errori
// a testo fisso e redact() è una seconda protezione (P-04).
import { parseFeed } from '../core/feed/parse-feed';
import { deriveStatus, type FeedOutcome } from '../core/status/derive-status';
import type { ServerState } from '../shared/api-types';
import { commandRefusal, isCommandAllowed, type ServerCommand } from '../shared/commands';
import { COMMAND_COOLDOWN, cooldownCookie } from './auth/cooldown';
import { loadConfig, type Config } from './config';
import { commandsEnabled, guardCommand } from './guards';
import { apiHeaders, errorResponse, internalErrorResponse, redact } from './http';
import { FeedError, fetchFeed } from './sources/feed';
import { GiantsControlError, restartServer, stopServer } from './sources/giants-control';
import { GiantsWebError, login } from './sources/giants-web';

/** I comandi di questo modulo: Avvia è di T-50. */
export type HandledCommand = Extract<ServerCommand, 'stop' | 'restart'>;

const RUN = { stop: stopServer, restart: restartServer } as const;

export async function handleCommand(request: Request, command: HandledCommand): Promise<Response> {
  let config: Config | undefined;
  try {
    config = loadConfig();
    const guard = guardCommand(request, config);
    if (!guard.ok) return guard.response;
    const state = await readState(config);
    if (state instanceof Response) return state;
    if (!isCommandAllowed(state, command)) {
      return errorResponse('STATE_CONFLICT', { message: commandRefusal(state, command) });
    }
    // Da qui si contatta GIANTS: l'attesa riparte da ora, sia che il comando riesca sia che fallisca
    const response = await runCommand(command, config);
    response.headers.append(
      'Set-Cookie',
      cooldownCookie(config.sessionSecret, Date.now(), COMMAND_COOLDOWN),
    );
    return response;
  } catch (error) {
    // Env mancanti o altro prima di contattare GIANTS: 500 INTERNAL, senza attesa
    return internalErrorResponse(error, config);
  }
}

/** Lo stato riletto dal feed, come `/api/status`; o la risposta di errore se il feed non si può leggere. */
async function readState(config: Config): Promise<ServerState | Response> {
  let outcome: FeedOutcome;
  try {
    const { xml, responseMs } = await fetchFeed(config);
    outcome = { kind: 'ok', feed: parseFeed(xml), responseMs };
  } catch (error) {
    if (!(error instanceof FeedError)) throw error;
    // Timeout e rete = il server non risponde: lo stato vale IRRAGGIUNGIBILE e il comando si rifiuta (R-44)
    if (error.reason === 'TIMEOUT' || error.reason === 'NETWORK') {
      outcome = { kind: 'unreachable' };
    } else {
      console.error(redact(error.message, config));
      return errorResponse('FEED_UNAVAILABLE');
    }
  }
  return deriveStatus({
    feed: outcome,
    tcpPingMs: null,
    checkedAt: new Date(),
    commandsEnabled: commandsEnabled(),
  }).state;
}

/** Login e comando, in questo ordine (§6.5). Non rifiuta mai: ogni errore diventa una risposta. */
async function runCommand(command: HandledCommand, config: Config): Promise<Response> {
  try {
    const session = await login(config);
    await RUN[command](config, session);
    return new Response(null, { status: 204, headers: apiHeaders() });
  } catch (error) {
    if (error instanceof GiantsWebError || error instanceof GiantsControlError) {
      return giantsErrorResponse(error, config);
    }
    return internalErrorResponse(error, config);
  }
}

/** Errore del client GIANTS → errore dell'API (§3.2, §6.5). */
function giantsErrorResponse(error: GiantsWebError | GiantsControlError, config: Config): Response {
  // Il messaggio ha solo testi fissi, senza indirizzo, utente, password né cookie; redact è una seconda protezione (P-04)
  console.error(redact(`Comando: ${error.message}`, config));
  switch (error.reason) {
    case 'LOGIN_FAILED':
      return errorResponse('GIANTS_LOGIN_FAILED');
    case 'TIMEOUT':
      // Il comando può essere partito prima dello scadere del tempo: lo si dice, senza nasconderlo (P-09)
      return errorResponse('TIMEOUT', {
        message:
          'Il server non ha risposto in tempo: il comando potrebbe essere partito lo stesso. Controlla lo stato prima di riprovare.',
      });
    // Una richiesta fuori dalla lista chiusa è un errore del sito, non di GIANTS: non parte mai (P-12)
    case 'FORBIDDEN_REQUEST':
      return internalErrorResponse(error, config);
    default:
      return errorResponse('COMMAND_FAILED');
  }
}
