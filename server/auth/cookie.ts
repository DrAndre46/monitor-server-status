// Costruzione e lettura del cookie di sessione (02-design.md §6.1, R-01, R-03).
// Il valore del token è base64url + un punto, quindi non serve nessuna codifica.
import { SESSION_COOKIE_NAME, SESSION_MAX_AGE_SEC } from './session';

// HttpOnly: lo script della pagina non lo legge. Secure: viaggia solo su HTTPS.
// SameSite=Lax: il browser non lo manda nelle richieste POST partite da un altro sito (CSRF).
const ATTRIBUTES = 'Path=/; HttpOnly; Secure; SameSite=Lax';

/** Valore dell'header `Set-Cookie` che apre la sessione. */
export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE_NAME}=${token}; Max-Age=${SESSION_MAX_AGE_SEC}; ${ATTRIBUTES}`;
}

/** Valore dell'header `Set-Cookie` che cancella la sessione: `Max-Age=0` fa scadere subito il cookie. */
export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE_NAME}=; Max-Age=0; ${ATTRIBUTES}`;
}

/** Legge un cookie dall'header `Cookie` della richiesta; `null` se manca. */
export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (header === null) return null;
  for (const pair of header.split(';')) {
    const separator = pair.indexOf('=');
    if (separator !== -1 && pair.slice(0, separator).trim() === name) {
      return pair.slice(separator + 1).trim();
    }
  }
  return null;
}
