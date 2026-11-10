// Controllo della sessione per le API protette (R-02, 02-design.md §3): senza sessione valida
// si risponde `401 UNAUTHENTICATED`. Login e logout sono le uniche API che non lo usano.
import type { Config } from '../config';
import { errorResponse } from '../http';
import { readCookie } from './cookie';
import { SESSION_COOKIE_NAME, verifySessionToken, type SessionPayload } from './session';

export type SessionCheck =
  { ok: true; session: SessionPayload } | { ok: false; response: Response };

/**
 * Verifica il cookie di sessione. Mancante, alterato e scaduto danno la stessa risposta 401:
 * a chi chiama non si dice perché. L'handler fa `if (!check.ok) return check.response;`.
 */
export function requireSession(request: Request, config: Config): SessionCheck {
  const token = readCookie(request, SESSION_COOKIE_NAME);
  const session = token === null ? null : verifySessionToken(token, config.sessionSecret);
  return session === null
    ? { ok: false, response: errorResponse('UNAUTHENTICATED') }
    : { ok: true, session };
}
