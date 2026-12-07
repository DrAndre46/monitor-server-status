// POST /api/log/analyze (T-22, T-26; 02-design.md §3.2, §5.1, §6.2, §6.4; R-14, R-33, R-40; D-18, D-36, D-81).
// Prima la sessione, poi il cooldown (P-05): senza login e durante l'attesa non si contatta GIANTS.
// Ogni richiesta che arriva a GIANTS rinnova il cooldown, anche se poi fallisce (D-81).
// Ogni analisi rifà il login (D-81): la sessione GIANTS non si tiene in memoria.
// Il salvataggio si legge dal feed web (solo il codice del feed, nessun login) in parallelo al login e alla pagina dei
// log, così non aggiunge tempo. Se non si legge l'analisi esce lo stesso, con `savegameRead: false` (T-26, P-09).
// Password e cookie GIANTS non escono mai: il client dà errori a testo fisso e redact() è una seconda protezione (P-04).
import { analyzeLog } from '../../core/log/analyze';
import {
  SavegameParseError,
  parseSavegame,
  type ParsedSavegame,
} from '../../core/savegame/parse-savegame';
import { checkCooldown, cooldownCookie } from '../../server/auth/cooldown';
import { requireSession } from '../../server/auth/require-session';
import { loadConfig, type Config } from '../../server/config';
import { errorResponse, internalErrorResponse, jsonResponse, redact } from '../../server/http';
import { FeedError, fetchSavegame } from '../../server/sources/feed';
import { GiantsWebError, login, logsPage } from '../../server/sources/giants-web';

export async function POST(request: Request): Promise<Response> {
  let config: Config | undefined;
  try {
    config = loadConfig();
    const check = requireSession(request, config);
    if (!check.ok) return check.response;
    const cooldown = checkCooldown(request, config.sessionSecret);
    if (!cooldown.allowed) {
      return errorResponse('COOLDOWN', { retryAfterSec: cooldown.retryAfterSec });
    }
    const response = await analysisResponse(config);
    // L'attesa riparte da ora, sia che l'analisi riesca sia che fallisca: ogni accesso a GIANTS conta (D-81)
    response.headers.append('Set-Cookie', cooldownCookie(config.sessionSecret));
    return response;
  } catch (error) {
    // Env mancanti o altro prima di contattare GIANTS: 500 INTERNAL, senza cooldown (§4.4)
    return internalErrorResponse(error, config);
  }
}

/** Legge il log da GIANTS e lo analizza. Non rifiuta mai: ogni errore diventa una risposta (anche il 500). */
async function analysisResponse(config: Config): Promise<Response> {
  try {
    // `readSavegame` non rifiuta mai: se il log fallisce, la risposta è l'errore del log
    const [page, savegame] = await Promise.all([readLogPage(config), readSavegame(config)]);
    return jsonResponse(
      analyzeLog({
        text: page.text,
        fileName: page.logFile,
        sizeBytes: page.sizeBytes,
        timeZone: config.serverTimezone,
        analyzedAt: new Date(),
        savegame,
      }),
    );
  } catch (error) {
    return error instanceof GiantsWebError
      ? giantsErrorResponse(error, config)
      : internalErrorResponse(error, config);
  }
}

/** Login e pagina dei log, in questo ordine (§6.4). */
async function readLogPage(config: Config): ReturnType<typeof logsPage> {
  const session = await login(config);
  return logsPage(config, session);
}

/**
 * Il salvataggio dal feed web, o `null` se non si può leggere (R-33). Un guasto del solo salvataggio non fa perdere
 * il log: l'analisi esce senza `inSavegame` e senza due tipi di indizio, e lo dice con `savegameRead` (P-09).
 */
async function readSavegame(config: Config): Promise<ParsedSavegame | null> {
  try {
    return parseSavegame(await fetchSavegame(config));
  } catch (error) {
    // Solo i messaggi dei nostri errori tipizzati, senza indirizzo, codice né testo del salvataggio (P-04, P-06)
    const known = error instanceof FeedError || error instanceof SavegameParseError;
    console.error(redact(`Salvataggio: ${known ? error.message : 'errore imprevisto'}`, config));
    return null;
  }
}

/** Errore del client GIANTS → errore dell'API (§3.2, D-81). */
function giantsErrorResponse(error: GiantsWebError, config: Config): Response {
  // Il messaggio ha solo testi fissi, senza indirizzo, utente, password né cookie; redact è una seconda protezione (P-04)
  console.error(redact(`Log: ${error.message}`, config));
  switch (error.reason) {
    case 'LOGIN_FAILED':
      return errorResponse('GIANTS_LOGIN_FAILED');
    case 'TIMEOUT':
      return errorResponse('TIMEOUT');
    // Una richiesta fuori dalla lista chiusa è un errore del sito, non di GIANTS: non parte mai (P-12)
    case 'FORBIDDEN_REQUEST':
      return internalErrorResponse(error, config);
    // UNEXPECTED_FORM (il form di avvio) non c'entra con i log: non succede, ma l'errore resta quello del log
    case 'NETWORK':
    case 'HTTP_STATUS':
    case 'REDIRECT':
    case 'TOO_LARGE':
    case 'UNEXPECTED_PAGE':
    case 'UNEXPECTED_FORM':
      return errorResponse('LOG_UNAVAILABLE');
  }
}
