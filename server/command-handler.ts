// Flusso comune dei comandi Ferma, Riavvia e Avvia (T-49, T-50; R-44, P-12; D-108, D-112, D-115;
// 02-design.md §6.5). Le tre API (`api/server/stop.ts`, `restart.ts`, `start.ts`) chiamano solo
// `handleCommand`; l'API che mostra le impostazioni di Avvia chiama `handleStartSettings`.
// Ordine: protezioni (`guards.ts`) → stato riletto dal feed → login admin → (solo Avvia) pagina iniziale,
// che dice se la partita è ferma e con quali campi parte → comando.
// Ogni richiesta che arriva a GIANTS apre l'attesa di 60 s, anche se poi fallisce (come D-81).
// Nessun tentativo automatico dopo un errore (D-112). Password e cookie non escono mai: il client dà errori
// a testo fisso e redact() è una seconda protezione (P-04).
import { parseFeed } from '../core/feed/parse-feed';
import { toStartSettings } from '../core/giants/start-settings';
import { deriveStatus, type FeedOutcome } from '../core/status/derive-status';
import type { ServerState } from '../shared/api-types';
import { commandRefusal, isCommandAllowed, type ServerCommand } from '../shared/commands';
import { COMMAND_COOLDOWN, cooldownCookie } from './auth/cooldown';
import { loadConfig, type Config } from './config';
import { commandsEnabled, guardCommand, guardRead } from './guards';
import { apiHeaders, errorResponse, internalErrorResponse, jsonResponse, redact } from './http';
import { FeedError, fetchFeed } from './sources/feed';
import {
  GiantsControlError,
  restartServer,
  startServer,
  stopServer,
} from './sources/giants-control';
import { GiantsWebError, homePage, login } from './sources/giants-web';

export type HandledCommand = ServerCommand;

/**
 * A che punto è l'operazione quando succede un errore: `read` = si leggono solo le impostazioni di Avvia, non
 * parte nulla; `before` = lettura prima dell'invio, il comando non è partito; `sent` = inviato, esito ignoto (P-09).
 */
type Stage = 'read' | 'before' | 'sent';

/** «Testo: nessun comando inviato.»; in sola lettura il comando non c'entra e resta «Testo.». */
function notSentText(base: string, stage: Stage, retry = false): string {
  return `${base}${stage === 'read' ? '' : ': nessun comando inviato'}.${retry ? ' Riprova tra poco.' : ''}`;
}

const ALREADY_RUNNING = 'La partita risulta già avviata';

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

/**
 * Login, per Avvia la pagina iniziale, e comando, in questo ordine (§6.5). Non rifiuta mai: ogni errore
 * diventa una risposta. `sent` dice se il comando è già partito: prima, un errore vuol dire che non si è
 * mosso nulla e lo si scrive; dopo, non si sa (P-09).
 */
async function runCommand(command: HandledCommand, config: Config): Promise<Response> {
  let sent = false;
  try {
    const session = await login(config);
    if (command === 'start') {
      // Lo stato vero lo dice la pagina GIANTS: il form di Start c'è solo a partita ferma (D-115)
      const page = await homePage(config, session);
      if (page.kind === 'RUNNING') {
        return errorResponse('STATE_CONFLICT', {
          message: notSentText(ALREADY_RUNNING, 'before'),
        });
      }
      sent = true;
      await startServer(config, session, page.fields);
    } else {
      sent = true;
      await (command === 'stop' ? stopServer : restartServer)(config, session);
    }
    return new Response(null, { status: 204, headers: apiHeaders() });
  } catch (error) {
    if (error instanceof GiantsWebError || error instanceof GiantsControlError) {
      return giantsErrorResponse(error, config, sent ? 'sent' : 'before');
    }
    return internalErrorResponse(error, config);
  }
}

/** Errore del client GIANTS → errore dell'API (§3.2, §6.5). */
function giantsErrorResponse(
  error: GiantsWebError | GiantsControlError,
  config: Config,
  stage: Stage,
): Response {
  // Il messaggio ha solo testi fissi, senza indirizzo, utente, password né cookie; redact è una seconda protezione (P-04)
  console.error(redact(`Comando: ${error.message}`, config));
  switch (error.reason) {
    case 'LOGIN_FAILED':
      return errorResponse('GIANTS_LOGIN_FAILED');
    case 'TIMEOUT':
      // Dopo l'invio il comando può essere partito prima dello scadere del tempo: lo si dice (P-09)
      return errorResponse('TIMEOUT', {
        message:
          stage === 'sent'
            ? 'Il server non ha risposto in tempo: il comando potrebbe essere partito lo stesso. Controlla lo stato prima di riprovare.'
            : notSentText('Il server non ha risposto in tempo', stage, true),
      });
    // Una richiesta fuori dalla lista chiusa è un errore del sito, non di GIANTS: non parte mai (P-12)
    case 'FORBIDDEN_REQUEST':
      return internalErrorResponse(error, config);
    // La pagina non ha il form atteso: non si avvia con impostazioni che il sito non conosce (V-14)
    case 'UNEXPECTED_PAGE':
    case 'UNEXPECTED_FORM':
      return errorResponse('COMMAND_FAILED', {
        message: notSentText('La pagina del server non ha le impostazioni attese', stage),
      });
    default:
      return errorResponse(
        'COMMAND_FAILED',
        stage === 'sent'
          ? {}
          : {
              message: notSentText('Non sono riuscito a leggere la pagina del server', stage, true),
            },
      );
  }
}

/**
 * `GET /api/server/start-settings`: le impostazioni con cui partirebbe la partita, per il dialogo di Avvia
 * (2B di D-115). Solo lettura: sessione valida e solo in Production (come i comandi, perché contatta
 * GIANTS), ma senza attesa di 60 s e senza leggere il feed. Con la partita già in corso `409`.
 */
export async function handleStartSettings(request: Request): Promise<Response> {
  let config: Config | undefined;
  try {
    config = loadConfig();
    const guard = guardRead(request, config);
    if (!guard.ok) return guard.response;
    const session = await login(config);
    const page = await homePage(config, session);
    if (page.kind === 'RUNNING') {
      return errorResponse('STATE_CONFLICT', { message: notSentText(ALREADY_RUNNING, 'read') });
    }
    return jsonResponse(toStartSettings(page.summary));
  } catch (error) {
    if (config !== undefined && error instanceof GiantsWebError) {
      return giantsErrorResponse(error, config, 'read');
    }
    return internalErrorResponse(error, config);
  }
}
