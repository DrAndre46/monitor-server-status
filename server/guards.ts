// Protezioni dei comandi di scrittura sul server di gioco (T-49; P-12, D-112; 02-design.md §6.5).
// Si applicano prima di toccare GIANTS, in questo ordine: metodo POST, sessione valida, `Origin` del sito,
// solo Production, attesa di 60 s dall'ultimo comando. Lo stato del server si rilegge dopo, in
// `command-handler.ts`. Funzioni senza I/O: ricevono richiesta, config ed env, e non leggono mai l'ora.
import { COMMAND_COOLDOWN, checkCooldown, type CooldownScope } from './auth/cooldown';
import { requireSession } from './auth/require-session';
import type { Config, EnvSource } from './config';
import { apiHeaders, errorResponse } from './http';

export type GuardResult = { ok: true } | { ok: false; response: Response };

/**
 * I comandi funzionano solo in Production (D-112): Preview e locale li rifiutano. Vercel mette
 * `VERCEL_ENV=production` solo nel deploy di produzione; `node dev-local.mjs` non lo mette.
 */
export function commandsEnabled(env: EnvSource = process.env): boolean {
  return env['VERCEL_ENV'] === 'production';
}

/**
 * La richiesta viene dalle pagine del sito: l'header `Origin` c'è (il browser lo manda su ogni POST) e ha
 * lo stesso host della richiesta. Si confronta l'host e non l'origine intera, perché dietro Vercel lo
 * schema visto dalla funzione può essere diverso da quello del browser.
 */
export function hasSameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (origin === null) return false;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    // Anche `Origin: null` (pagine isolate, file locali) finisce qui
    return false;
  }
}

/**
 * Lettura che contatta GIANTS (le impostazioni di Avvia, T-50): solo `GET`, sessione valida e solo in
 * Production, per non contattare GIANTS da Preview o dal locale (P-03). Niente `Origin` (il browser non lo
 * manda sui `GET` della stessa origine) e niente attesa: non cambia nulla sul server.
 */
export function guardRead(
  request: Request,
  config: Config,
  env: EnvSource = process.env,
): GuardResult {
  if (request.method !== 'GET') {
    return {
      ok: false,
      response: new Response(null, { status: 405, headers: apiHeaders({ Allow: 'GET' }) }),
    };
  }
  const session = requireSession(request, config);
  if (!session.ok) return session;
  if (!commandsEnabled(env)) return { ok: false, response: errorResponse('COMMANDS_DISABLED') };
  return { ok: true };
}

/**
 * Metodo, sessione, `Origin`, Production e attesa: se uno manca, la risposta da restituire così com'è.
 * L'attesa è quella dei comandi del server, o di un altro conto (le azioni sulle mod, T-51); con `null` non
 * c'è attesa (il token dello zip, T-53, non contatta GIANTS).
 */
export function guardCommand(
  request: Request,
  config: Config,
  env: EnvSource = process.env,
  now: number = Date.now(),
  scope: CooldownScope | null = COMMAND_COOLDOWN,
): GuardResult {
  if (request.method !== 'POST') {
    return {
      ok: false,
      response: new Response(null, { status: 405, headers: apiHeaders({ Allow: 'POST' }) }),
    };
  }
  const session = requireSession(request, config);
  if (!session.ok) return session;
  if (!hasSameOrigin(request)) return { ok: false, response: errorResponse('FORBIDDEN_ORIGIN') };
  if (!commandsEnabled(env)) return { ok: false, response: errorResponse('COMMANDS_DISABLED') };
  return scope === null ? { ok: true } : guardCooldown(request, config, now, scope);
}

/**
 * La sola attesa di 60 s. Sta a parte per l'inoltro dello zip, che la controlla dopo aver letto quale file
 * cancellare: il rifiuto con `429` non deve lasciare lo zip sul Blob (T-53).
 */
export function guardCooldown(
  request: Request,
  config: Config,
  now: number,
  scope: CooldownScope,
): GuardResult {
  const cooldown = checkCooldown(request, config.sessionSecret, now, scope);
  if (!cooldown.allowed) {
    return {
      ok: false,
      response: errorResponse('COOLDOWN', {
        retryAfterSec: cooldown.retryAfterSec,
        message: 'Un comando è appena stato inviato: attendi prima di darne un altro.',
      }),
    };
  }
  return { ok: true };
}
