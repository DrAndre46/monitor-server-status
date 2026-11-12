// POST /api/log/analyze (T-22; 02-design.md §3.2, §5.1, §6.2, §6.4; R-14, R-40; D-18, D-36, D-81).
// Prima la sessione, poi il cooldown (P-05): senza login e durante l'attesa non si contatta GIANTS.
// Ogni richiesta che arriva a GIANTS rinnova il cooldown, anche se poi fallisce (D-81).
// Ogni analisi rifà il login (D-81): la sessione GIANTS non si tiene in memoria.
// Password e cookie GIANTS non escono mai: il client dà errori a testo fisso e redact() è una seconda protezione (P-04).
import { analyzeLog } from '../../core/log/analyze';
import { checkCooldown, cooldownCookie } from '../../server/auth/cooldown';
import { requireSession } from '../../server/auth/require-session';
import { loadConfig, type Config } from '../../server/config';
import { errorResponse, internalErrorResponse, jsonResponse, redact } from '../../server/http';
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
    const session = await login(config);
    const page = await logsPage(config, session);
    return jsonResponse(
      analyzeLog({
        text: page.text,
        fileName: page.logFile,
        sizeBytes: page.sizeBytes,
        timeZone: config.serverTimezone,
        analyzedAt: new Date(),
      }),
    );
  } catch (error) {
    return error instanceof GiantsWebError
      ? giantsErrorResponse(error, config)
      : internalErrorResponse(error, config);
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
    case 'NETWORK':
    case 'HTTP_STATUS':
    case 'REDIRECT':
    case 'TOO_LARGE':
    case 'UNEXPECTED_PAGE':
      return errorResponse('LOG_UNAVAILABLE');
  }
}
