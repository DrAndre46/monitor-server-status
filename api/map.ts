// GET /api/map (T-14; 02-design.md §3.2, §7; R-12, P-04, P-05; D-62).
// Fa da proxy all'immagine della mappa: il browser non chiama mai l'interfaccia GIANTS (P-04).
// Prima la sessione, poi la cache in memoria e solo dopo il server di gioco.
import { requireSession } from '../server/auth/require-session';
import { loadConfig, type Config } from '../server/config';
import { apiHeaders, errorResponse, internalErrorResponse, redact } from '../server/http';
import { FeedError, fetchMap } from '../server/sources/feed';

// Durata della cache, sia nel browser sia nella memoria della funzione (§7)
const CACHE_SEC = 300;

interface CachedMap {
  readonly jpeg: Uint8Array<ArrayBuffer>;
  /** `Date.now()` di quando l'immagine è arrivata. */
  readonly storedAt: number;
}

// Vive quanto l'istanza della funzione: Vercel può riusarla tra due richieste oppure no (§7)
let cached: CachedMap | null = null;

export async function GET(request: Request): Promise<Response> {
  let config: Config | undefined;
  try {
    config = loadConfig();
    const check = requireSession(request, config);
    if (!check.ok) return check.response;
    return await mapResponse(config);
  } catch (error) {
    // Env mancanti o errori del sito: 500 INTERNAL, con il dettaglio solo nei log (§4.4)
    return internalErrorResponse(error, config);
  }
}

async function mapResponse(config: Config): Promise<Response> {
  try {
    return imageResponse(await currentMap(config));
  } catch (error) {
    if (!(error instanceof FeedError)) throw error;
    // Il messaggio di FeedError non ha indirizzo né codice; redact è una seconda protezione (P-04)
    console.error(redact(`Mappa: ${error.message}`, config));
    return errorResponse('FEED_UNAVAILABLE');
  }
}

async function currentMap(config: Config): Promise<Uint8Array<ArrayBuffer>> {
  if (cached !== null && Date.now() - cached.storedAt < CACHE_SEC * 1000) return cached.jpeg;
  // Un'immagine scaduta non si usa più, nemmeno se il server ora non risponde (D-62)
  cached = null;
  const jpeg = await fetchMap(config);
  cached = { jpeg, storedAt: Date.now() };
  return jpeg;
}

function imageResponse(jpeg: Uint8Array<ArrayBuffer>): Response {
  // Content-Type fisso e mai quello del server GIANTS: con `nosniff` il browser lo tratta solo
  // come immagine. `private`: la cache del browser sì, quelle condivise (CDN) no
  const headers = apiHeaders({
    'Cache-Control': `private, max-age=${String(CACHE_SEC)}`,
    'Content-Type': 'image/jpeg',
  });
  return new Response(jpeg, { status: 200, headers });
}
