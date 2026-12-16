// GET /api/mods (T-25; 02-design.md §3.2; R-30; D-77).
// Mod attive, cioè quelle del feed, DLC compresi (R-30, D-70); a partita ferma, in Production, quelle accese
// per il server secondo la pagina Mod di GIANTS (D-124). È separata da /api/status perché
// l'elenco (circa 150 KB) non serve a ogni aggiornamento (§3.2). Prima la sessione, poi il feed (P-05).
import { parseFeed } from '../core/feed/parse-feed';
import type { ModsResponse } from '../shared/api-types';
import { requireSession } from '../server/auth/require-session';
import { loadConfig, type Config } from '../server/config';
import { commandsEnabled } from '../server/guards';
import { errorResponse, internalErrorResponse, jsonResponse, redact } from '../server/http';
import { activeModsFromGiants } from '../server/mod-handler';
import { FeedError, fetchFeed } from '../server/sources/feed';

export async function GET(request: Request): Promise<Response> {
  let config: Config | undefined;
  try {
    config = loadConfig();
    const check = requireSession(request, config);
    if (!check.ok) return check.response;
    return await modsResponse(config);
  } catch (error) {
    // Env mancanti, XML non valido o formato inatteso (FeedParseError): 500 INTERNAL, come /api/status (D-54)
    return internalErrorResponse(error, config);
  }
}

async function modsResponse(config: Config): Promise<Response> {
  let xml: string;
  try {
    ({ xml } = await fetchFeed(config));
  } catch (error) {
    // fetchFeed rifiuta solo con FeedError: qualunque altra cosa è un errore del sito (500)
    if (!(error instanceof FeedError)) throw error;
    // Qui non c'è uno stato «irraggiungibile» da mostrare: ogni errore del feed, anche timeout e rete,
    // è un 502 (§3.2, D-77). Il messaggio non ha indirizzo né codice; redact è una seconda protezione (P-04)
    console.error(redact(`Mod: ${error.message}`, config));
    return errorResponse('FEED_UNAVAILABLE');
  }
  // parseFeed sta fuori dal try: un XML non valido arriva al catch di GET e diventa 500 (D-54)
  const feed = parseFeed(xml);
  let active = feed.mods;
  // Feed senza partita: è vuoto (D-77). In Production l'Elenco si legge allora dalla pagina Mod di GIANTS, così
  // resta uguale a quando la partita è accesa (D-124); da Preview e dal locale GIANTS non si contatta (P-03)
  if (feed.server === null && commandsEnabled()) {
    const read = await activeModsFromGiants(config);
    if (read instanceof Response) return read;
    active = read;
  }
  // L'ora è quella in cui il dato è arrivato
  const body: ModsResponse = { checkedAt: new Date().toISOString(), active };
  return jsonResponse(body);
}
