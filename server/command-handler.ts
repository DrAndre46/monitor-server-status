// Flusso comune dei comandi Ferma, Riavvia e Avvia (T-49, T-50; R-44, P-12; D-108, D-112, D-115, D-117;
// 02-design.md §6.5). Le tre API (`api/server/stop.ts`, `restart.ts`, `start.ts`) chiamano solo
// `handleCommand`; l'API che mostra le impostazioni di Avvia chiama `handleStartSettings`.
// Ordine: protezioni (`guards.ts`) → stato riletto dal feed → login admin → pagina iniziale, che dice se la
// partita è ferma (e con quali campi parte, per Avvia) → comando → per Ferma e Avvia, verifica sulla stessa
// pagina che GIANTS abbia eseguito il comando: il suo `303` arriva a qualunque `POST`, eseguito o no (D-117).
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
  type CommandReceipt,
} from './sources/giants-control';
import { GiantsWebError, homePage, login, type GiantsSession } from './sources/giants-web';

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
const ALREADY_STOPPED = 'La partita risulta già ferma';

/**
 * Dopo Ferma e Avvia si rilegge la pagina GIANTS: subito, come fa il browser dopo il `303`, e poi dopo queste
 * attese (in ms), finché non mostra lo stato voluto. Il tempo totale resta sotto il limite di 30 s del
 * browser (`COMMAND_TIMEOUT_MS`): le attese danno 9 s e nessuna lettura parte oltre `VERIFY_BUDGET_MS`.
 */
const VERIFY_WAITS_MS: readonly number[] = [0, 2000, 3000, 4000];
const VERIFY_BUDGET_MS = 11_000;

type Verified = 'STOPPED' | 'RUNNING';
const SEEN_WORDS: Readonly<Record<Verified | 'UNKNOWN', string>> = {
  STOPPED: 'ferma',
  RUNNING: 'in corso',
  UNKNOWN: 'illeggibile',
};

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

/**
 * Lo stato riletto dal feed, come `/api/status`; o la risposta di errore se il feed non si può leggere.
 * Lo usano anche le azioni sulle mod (`mod-handler.ts`).
 */
export async function readState(config: Config): Promise<ServerState | Response> {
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
 * Login, pagina iniziale e comando, in questo ordine (§6.5), poi la verifica (D-117). Non rifiuta mai: ogni
 * errore diventa una risposta. `sent` dice se il comando è già partito: prima, un errore vuol dire che non si
 * è mosso nulla e lo si scrive; dopo, non si sa (P-09).
 */
async function runCommand(command: HandledCommand, config: Config): Promise<Response> {
  let sent = false;
  try {
    const session = await login(config);
    // Lo stato vero lo dice la pagina GIANTS: Avvia ha il form di Start, gli altri Stop e Restart (D-115)
    const page = await homePage(config, session);
    if (command === 'start') {
      if (page.kind === 'RUNNING') {
        return errorResponse('STATE_CONFLICT', {
          message: notSentText(ALREADY_RUNNING, 'before'),
        });
      }
      sent = true;
      const receipt = await startServer(config, session, page.fields);
      return await verified(command, 'RUNNING', receipt, config, session);
    }
    if (page.kind === 'STOPPED') {
      return errorResponse('STATE_CONFLICT', { message: notSentText(ALREADY_STOPPED, 'before') });
    }
    sent = true;
    if (command === 'stop') {
      const receipt = await stopServer(config, session);
      return await verified(command, 'STOPPED', receipt, config, session);
    }
    // Riavvia: la pagina non dice se il riavvio è partito (resta in corso prima e dopo), quindi si registra solo la risposta
    logReceipt(command, await restartServer(config, session), []);
    return new Response(null, { status: 204, headers: apiHeaders() });
  } catch (error) {
    if (error instanceof GiantsWebError || error instanceof GiantsControlError) {
      return giantsErrorResponse(error, config, sent ? 'sent' : 'before');
    }
    return internalErrorResponse(error, config);
  }
}

/**
 * Rilegge la pagina GIANTS finché mostra lo stato voluto: 204 se lo mostra, altrimenti `COMMAND_FAILED` che
 * dice che GIANTS ha risposto ma non ha eseguito (finora). Un errore di lettura vale «non ancora».
 */
async function verified(
  command: HandledCommand,
  expected: Verified,
  receipt: CommandReceipt,
  config: Config,
  session: GiantsSession,
): Promise<Response> {
  const seen: (Verified | 'UNKNOWN')[] = [];
  const startedAt = Date.now();
  let confirmed = false;
  for (const wait of VERIFY_WAITS_MS) {
    if (wait > 0) {
      if (Date.now() - startedAt + wait > VERIFY_BUDGET_MS) break;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
    const kind = await readKind(config, session);
    seen.push(kind);
    if (kind === expected) {
      confirmed = true;
      break;
    }
  }
  logReceipt(command, receipt, seen);
  if (confirmed) return new Response(null, { status: 204, headers: apiHeaders() });
  const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
  const unit = seconds === 1 ? 'secondo' : 'secondi';
  const [still, again, panel] =
    expected === 'STOPPED'
      ? ['ancora in corso', 'Ferma', 'fermala']
      : ['ancora ferma', 'Avvia', 'avviala'];
  // Cosa fare ora: la risposta di GIANTS non basta a dire se il comando è arrivato tardi o è stato ignorato
  return errorResponse('COMMAND_FAILED', {
    message: `GIANTS ha risposto, ma la partita risulta ${still} dopo ${String(seconds)} ${unit}. Aspetta un minuto e guarda lo stato: se non è cambiato, riprova ${again}. Se non funziona nemmeno al secondo tentativo, ${panel} dal pannello di GIANTS.`,
  });
}

/** Lo stato mostrato dalla pagina GIANTS adesso; `UNKNOWN` se non si riesce a leggerla. */
async function readKind(config: Config, session: GiantsSession): Promise<Verified | 'UNKNOWN'> {
  try {
    return (await homePage(config, session)).kind;
  } catch (error) {
    if (error instanceof GiantsWebError) return 'UNKNOWN';
    throw error;
  }
}

/**
 * Una riga nel log della funzione per ogni comando: stato HTTP e percorso del rimando di GIANTS e cosa ha
 * mostrato la pagina nelle letture successive. Solo numeri e parole fisse: nessun indirizzo, utente, password
 * o cookie (P-04). Serve a capire cosa risponde GIANTS quando un comando non ha effetto (D-117).
 */
function logReceipt(
  command: HandledCommand,
  receipt: CommandReceipt,
  seen: readonly (Verified | 'UNKNOWN')[],
): void {
  const redirect = receipt.redirectPath === null ? '' : ` verso ${receipt.redirectPath}`;
  // Chrome ottiene `x-status=-2` quando GIANTS esegue Stop: la sua assenza dice che il corpo non è stato letto (D-118)
  const xStatus = receipt.xStatus === null ? ', senza x-status' : `, x-status ${receipt.xStatus}`;
  const words = seen.map((kind) => SEEN_WORDS[kind]).join(', ');
  const pages = seen.length === 0 ? '' : `; pagina nelle letture: ${words}`;
  console.info(
    `Comando ${command}: GIANTS ha risposto con lo stato HTTP ${String(receipt.status)}${redirect}${xStatus}${pages}`,
  );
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
