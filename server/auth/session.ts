// Sessione firmata: valore del cookie `base64url(payload).firma` (02-design.md §6.1, R-01, R-02).
// La firma è HMAC-SHA256 con SESSION_SECRET. Non c'è revoca lato server: per invalidare tutte le
// sessioni si cambia SESSION_SECRET. Le funzioni non leggono mai l'env: ricevono il segreto.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE_NAME = 'fs25_session';
/** Durata della sessione: 30 giorni (§6.1). Serve anche al `Max-Age` del cookie, in T-06. */
export const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60;

// Un segreto corto si indovina a forza bruta e permette di falsificare le sessioni
const MIN_SECRET_LENGTH = 32;

export interface SessionPayload {
  /** Nome utente. */
  u: string;
  /** Scadenza, in millisecondi dall'epoca Unix (come `Date.now()`). */
  exp: number;
}

function assertSecret(secret: string): void {
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`SESSION_SECRET troppo corto: servono almeno ${MIN_SECRET_LENGTH} caratteri.`);
  }
}

function sign(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body).digest('base64url');
}

function signatureMatches(body: string, signature: string, secret: string): boolean {
  const given = Buffer.from(signature);
  const expected = Buffer.from(sign(body, secret));
  // timingSafeEqual richiede buffer della stessa lunghezza; la lunghezza della firma non è un segreto
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// Si legge solo dopo aver verificato la firma, ma il controllo dei tipi serve comunque:
// un payload firmato in passato con un'altra forma non deve passare per buono
function parsePayload(body: string): SessionPayload | null {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const { u, exp } = { u: record['u'], exp: record['exp'] };
  if (typeof u !== 'string' || u === '') return null;
  if (typeof exp !== 'number' || !Number.isFinite(exp)) return null;
  return { u, exp };
}

/** Crea il valore del cookie di sessione. `now` si passa solo nei test. */
export function createSessionToken(
  username: string,
  secret: string,
  now: number = Date.now(),
): string {
  assertSecret(secret);
  const payload: SessionPayload = { u: username, exp: now + SESSION_MAX_AGE_SEC * 1000 };
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  return `${body}.${sign(body, secret)}`;
}

/**
 * Restituisce il payload se la firma è valida e la sessione non è scaduta, altrimenti `null`:
 * a chi chiama non serve sapere perché (firma errata, formato rotto o scaduta), risponde sempre 401.
 */
export function verifySessionToken(
  token: string,
  secret: string,
  now: number = Date.now(),
): SessionPayload | null {
  assertSecret(secret);
  const parts = token.split('.');
  const [body, signature] = parts;
  if (parts.length !== 2 || !body || !signature) return null;
  if (!signatureMatches(body, signature, secret)) return null;
  const payload = parsePayload(body);
  // Alla scadenza esatta la sessione è già finita
  return payload !== null && payload.exp > now ? payload : null;
}
