// Cooldown dell'analisi del log (02-design.md §6.2, R-40, D-07, D-18, D-81).
// Senza storage condiviso (D-08) l'unico limite affidabile è un cookie firmato con l'ora dell'ultima
// analisi: vale per browser, e chi cancella i cookie lo aggira. Con un solo utente (D-35) basta (D-18).
// Le funzioni non leggono mai l'env: ricevono il segreto.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readCookie } from './cookie';

export const COOLDOWN_COOKIE_NAME = 'fs25_cooldown';
/** Attesa minima fra due analisi (D-07). */
export const COOLDOWN_SEC = 60;
/** Il cookie viaggia solo verso l'API dell'analisi: nessun'altra richiesta lo porta con sé. */
export const COOLDOWN_PATH = '/api/log/analyze';

const COOLDOWN_MS = COOLDOWN_SEC * 1000;
// Come il cookie di sessione: lo script della pagina non lo legge, e non parte da altri siti
const ATTRIBUTES = `Path=${COOLDOWN_PATH}; HttpOnly; Secure; SameSite=Lax`;

export type CooldownCheck = { allowed: true } | { allowed: false; retryAfterSec: number };

function sign(body: string, secret: string): string {
  // Il nome del cookie davanti al testo separa questa firma da quella della sessione: un cookie non vale per l'altro
  return createHmac('sha256', secret).update(`${COOLDOWN_COOKIE_NAME}.${body}`).digest('base64url');
}

/** L'ora dell'ultima analisi, in millisecondi, se il cookie ha una firma valida e la forma attesa. */
function lastAnalysisAt(token: string, secret: string): number | null {
  const parts = token.split('.');
  const [body, signature] = parts;
  if (parts.length !== 2 || !body || !signature) return null;
  const given = Buffer.from(signature);
  const expected = Buffer.from(sign(body, secret));
  // timingSafeEqual richiede buffer della stessa lunghezza; la lunghezza della firma non è un segreto
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    const at = typeof value === 'object' && value !== null ? (value as { t?: unknown }).t : null;
    return typeof at === 'number' && Number.isFinite(at) ? at : null;
  } catch {
    return null;
  }
}

/**
 * Dice se si può lanciare un'analisi. Un cookie assente, alterato, firmato con un altro segreto o
 * scaduto vale come nessun cookie: a chi chiama non serve sapere perché (come la sessione).
 * `now` si passa solo nei test.
 */
export function checkCooldown(
  request: Request,
  secret: string,
  now: number = Date.now(),
): CooldownCheck {
  const token = readCookie(request, COOLDOWN_COOKIE_NAME);
  const at = token === null ? null : lastAnalysisAt(token, secret);
  if (at === null) return { allowed: true };
  // Il tetto copre l'orologio di un'altra istanza della funzione, indietro rispetto a questa
  const waitMs = Math.min(COOLDOWN_MS, at + COOLDOWN_MS - now);
  return waitMs > 0 ? { allowed: false, retryAfterSec: waitMs / 1000 } : { allowed: true };
}

/** Valore dell'header `Set-Cookie` che apre l'attesa di 60 s dall'ora `now`. */
export function cooldownCookie(secret: string, now: number = Date.now()): string {
  const body = Buffer.from(JSON.stringify({ t: now }), 'utf8').toString('base64url');
  return `${COOLDOWN_COOKIE_NAME}=${body}.${sign(body, secret)}; Max-Age=${COOLDOWN_SEC}; ${ATTRIBUTES}`;
}
