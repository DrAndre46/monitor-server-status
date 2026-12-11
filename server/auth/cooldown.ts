// Cooldown dell'analisi del log (02-design.md §6.2, R-40, D-07, D-18, D-81) e dei comandi del server (§6.5, D-112).
// Senza storage condiviso (D-08) l'unico limite affidabile è un cookie firmato con l'ora dell'ultima
// analisi: vale per browser, e chi cancella i cookie lo aggira. Con un solo utente (D-35) basta (D-18).
// Le funzioni non leggono mai l'env: ricevono il segreto.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { readCookie } from './cookie';

export const COOLDOWN_COOKIE_NAME = 'fs25_cooldown';
/** Attesa minima fra due analisi (D-07) o fra due comandi (D-112). */
export const COOLDOWN_SEC = 60;
/** Il cookie viaggia solo verso l'API dell'analisi: nessun'altra richiesta lo porta con sé. */
export const COOLDOWN_PATH = '/api/log/analyze';

const COOLDOWN_MS = COOLDOWN_SEC * 1000;

/** Un cooldown: il nome del suo cookie e l'unico percorso a cui il browser lo rimanda. */
export interface CooldownScope {
  readonly cookieName: string;
  readonly path: string;
}

/** Analisi del log: lo scopo di default, quello di prima di T-49. */
export const ANALYSIS_COOLDOWN: CooldownScope = {
  cookieName: COOLDOWN_COOKIE_NAME,
  path: COOLDOWN_PATH,
};

/** Comandi del server (D-112): un solo conto per tutte le azioni di `/api/server/…`, separato dall'analisi. */
export const COMMAND_COOLDOWN: CooldownScope = {
  cookieName: 'fs25_command_cooldown',
  path: '/api/server',
};

/**
 * Azioni sulle mod (T-51, D-109): un conto suo, per tutte le azioni di `/api/mods/…`, separato dai comandi del
 * server e dall'analisi. Il cookie viaggia solo verso `/api/mods`: è un altro percorso di `/api/server`.
 */
export const MOD_COOLDOWN: CooldownScope = {
  cookieName: 'fs25_mod_cooldown',
  path: '/api/mods',
};

// Come il cookie di sessione: lo script della pagina non lo legge, e non parte da altri siti
const attributes = (scope: CooldownScope): string =>
  `Path=${scope.path}; HttpOnly; Secure; SameSite=Lax`;

export type CooldownCheck = { allowed: true } | { allowed: false; retryAfterSec: number };

function sign(body: string, secret: string, scope: CooldownScope): string {
  // Il nome del cookie davanti al testo separa questa firma da quella della sessione e dagli altri
  // cooldown: un cookie non vale per l'altro
  return createHmac('sha256', secret).update(`${scope.cookieName}.${body}`).digest('base64url');
}

/** L'ora dell'ultima azione, in millisecondi, se il cookie ha una firma valida e la forma attesa. */
function lastActionAt(token: string, secret: string, scope: CooldownScope): number | null {
  const parts = token.split('.');
  const [body, signature] = parts;
  if (parts.length !== 2 || !body || !signature) return null;
  const given = Buffer.from(signature);
  const expected = Buffer.from(sign(body, secret, scope));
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
 * Dice se si può lanciare un'analisi (o, con `scope`, un comando). Un cookie assente, alterato,
 * firmato con un altro segreto o scaduto vale come nessun cookie: a chi chiama non serve sapere
 * perché (come la sessione). `now` si passa solo nei test.
 */
export function checkCooldown(
  request: Request,
  secret: string,
  now: number = Date.now(),
  scope: CooldownScope = ANALYSIS_COOLDOWN,
): CooldownCheck {
  const token = readCookie(request, scope.cookieName);
  const at = token === null ? null : lastActionAt(token, secret, scope);
  if (at === null) return { allowed: true };
  // Il tetto copre l'orologio di un'altra istanza della funzione, indietro rispetto a questa
  const waitMs = Math.min(COOLDOWN_MS, at + COOLDOWN_MS - now);
  return waitMs > 0 ? { allowed: false, retryAfterSec: waitMs / 1000 } : { allowed: true };
}

/** Valore dell'header `Set-Cookie` che apre l'attesa di 60 s dall'ora `now`. */
export function cooldownCookie(
  secret: string,
  now: number = Date.now(),
  scope: CooldownScope = ANALYSIS_COOLDOWN,
): string {
  const body = Buffer.from(JSON.stringify({ t: now }), 'utf8').toString('base64url');
  return `${scope.cookieName}=${body}.${sign(body, secret, scope)}; Max-Age=${COOLDOWN_SEC}; ${attributes(scope)}`;
}
