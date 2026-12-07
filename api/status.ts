// GET /api/status (T-10; 02-design.md §3.2, §4.1, §4.4; R-10…R-13, R-20; D-54).
// Prima la sessione: senza login non si contatta il server di gioco (P-05). Poi feed e ping insieme,
// così la risposta arriva entro il timeout del feed (5 s) e non dopo 5 + 2 s (§4.1).
import { parseFeed } from '../core/feed/parse-feed';
import { deriveStatus, type FeedOutcome } from '../core/status/derive-status';
import { requireSession } from '../server/auth/require-session';
import { loadConfig, type Config } from '../server/config';
import { commandsEnabled } from '../server/guards';
import { errorResponse, internalErrorResponse, jsonResponse, redact } from '../server/http';
import { FeedError, fetchFeed, type FeedErrorReason } from '../server/sources/feed';
import { pingGame } from '../server/sources/ping';

// Solo timeout e rete vogliono dire «il feed non risponde»: diventano lo stato IRRAGGIUNGIBILE (§4.1)
const UNREACHABLE: ReadonlySet<FeedErrorReason> = new Set(['TIMEOUT', 'NETWORK']);

export async function GET(request: Request): Promise<Response> {
  let config: Config | undefined;
  try {
    config = loadConfig();
    const check = requireSession(request, config);
    if (!check.ok) return check.response;
    return await checkStatus(config);
  } catch (error) {
    // Env mancanti, XML non valido o formato inatteso (FeedParseError): 500 INTERNAL (§4.4, D-54)
    return internalErrorResponse(error, config);
  }
}

async function checkStatus(config: Config): Promise<Response> {
  // allSettled e non all: un ping fallito non deve far perdere il feed, e viceversa
  const [feed, ping] = await Promise.allSettled([fetchFeed(config), pingGame(config)]);
  let outcome: FeedOutcome;
  if (feed.status === 'fulfilled') {
    outcome = { kind: 'ok', feed: parseFeed(feed.value.xml), responseMs: feed.value.responseMs };
  } else if (isUnreachable(feed.reason)) {
    outcome = { kind: 'unreachable' };
  } else {
    return unusableFeedResponse(feed.reason, config);
  }
  const tcpPingMs = ping.status === 'fulfilled' ? ping.value.ms : null;
  // L'ora del controllo è quella in cui i dati sono arrivati
  return jsonResponse(
    deriveStatus({
      feed: outcome,
      tcpPingMs,
      checkedAt: new Date(),
      commandsEnabled: commandsEnabled(),
    }),
  );
}

function isUnreachable(error: unknown): boolean {
  return error instanceof FeedError && UNREACHABLE.has(error.reason);
}

/** Il feed risponde ma non si può usare (HTTP_STATUS, REDIRECT, TOO_LARGE): 502 (D-54). */
function unusableFeedResponse(error: unknown, config: Config): Response {
  // fetchFeed rifiuta solo con FeedError: qualunque altra cosa è un errore del sito
  if (!(error instanceof FeedError)) return internalErrorResponse(error, config);
  // Il messaggio di FeedError ha solo lo stato HTTP; redact è una seconda protezione (P-04)
  console.error(redact(error.message, config));
  return errorResponse('FEED_UNAVAILABLE');
}
