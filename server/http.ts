// Risposte JSON, errori delle API, header di sicurezza e redact() (02-design.md §3, §6.3, P-04).
// Gli handler usano le API web standard (Request/Response, D-48): nessuna dipendenza in più.

import type { ApiError } from '../shared/api-types';
import { sensitiveValues, type Config } from './config';

export type ApiErrorCode = ApiError['error'];

/** Header di §6.3, da mettere su ogni risposta delle API. */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

// Stato HTTP di ogni errore (tabella di §3.2) e testo di default in italiano, senza dati sensibili
const ERROR_DETAILS: Readonly<Record<ApiErrorCode, { status: number; message: string }>> = {
  UNAUTHENTICATED: { status: 401, message: 'Accesso richiesto: effettua il login.' },
  INVALID_CREDENTIALS: { status: 401, message: 'Credenziali non valide' },
  TOO_MANY_ATTEMPTS: { status: 429, message: 'Troppi tentativi di accesso: riprova più tardi.' },
  COOLDOWN: { status: 429, message: 'Analisi appena eseguita: attendi prima di rilanciarla.' },
  FEED_UNAVAILABLE: { status: 502, message: 'Il feed del server non è raggiungibile.' },
  GIANTS_LOGIN_FAILED: { status: 502, message: 'Accesso al pannello del server rifiutato.' },
  LOG_UNAVAILABLE: { status: 502, message: 'Il log del server non è raggiungibile.' },
  TIMEOUT: { status: 504, message: 'Il server non ha risposto in tempo.' },
  FORBIDDEN_ORIGIN: { status: 403, message: 'Richiesta non ammessa da questo indirizzo.' },
  COMMANDS_DISABLED: { status: 403, message: 'I comandi funzionano solo sul sito in produzione.' },
  STATE_CONFLICT: {
    status: 409,
    message: 'Il comando non è ammesso nello stato attuale del server.',
  },
  COMMAND_FAILED: {
    status: 502,
    message: 'Il server non ha confermato il comando: controlla lo stato prima di riprovare.',
  },
  INVALID_REQUEST: { status: 400, message: 'Richiesta non valida.' },
  UPLOAD_NOT_CONFIGURED: {
    status: 503,
    message: 'Il caricamento degli zip non è attivo su questo sito.',
  },
  INTERNAL: { status: 500, message: 'Errore interno: riprova più tardi.' },
};

/** Header di una risposta delle API: sicurezza + `no-store`; `extra` può sostituirli (es. /api/map). */
export function apiHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(SECURITY_HEADERS);
  headers.set('Cache-Control', 'no-store');
  new Headers(extra).forEach((value, key) => headers.set(key, value));
  return headers;
}

export function jsonResponse(body: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = apiHeaders(extraHeaders);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(body), { status, headers });
}

export interface ErrorOptions {
  /** Sostituisce il testo di default; deve essere in italiano e senza dati sensibili. */
  message?: string;
  retryAfterSec?: number;
}

/** Risposta di errore nel formato `ApiError`; lo stato HTTP segue il codice, così non divergono. */
export function errorResponse(code: ApiErrorCode, options: ErrorOptions = {}): Response {
  const { status, message } = ERROR_DETAILS[code];
  const body: ApiError = { error: code, message: options.message ?? message };
  const headers = new Headers();
  if (options.retryAfterSec !== undefined) {
    // Si arrotonda per eccesso: dire "0 s" farebbe riprovare il client troppo presto
    body.retryAfterSec = Math.ceil(options.retryAfterSec);
    headers.set('Retry-After', String(body.retryAfterSec));
  }
  return jsonResponse(body, status, headers);
}

/**
 * Errore imprevisto: il dettaglio va solo nei log (con redact), la risposta resta generica (§4.4).
 * Passare `config` permette di nascondere anche i valori noti, non solo quelli riconoscibili a occhio.
 */
export function internalErrorResponse(cause: unknown, config?: Config): Response {
  const detail =
    cause instanceof Error
      ? (cause.stack ?? `${cause.name}: ${cause.message}`)
      : 'errore non previsto';
  console.error(redact(detail, config));
  return errorResponse('INTERNAL');
}

// --- redact -----------------------------------------------------------------------------------

const MASK = '[nascosto]';
const ADDRESS_MASK = '[indirizzo nascosto]';
// Sotto i 3 caratteri un valore noto (es. un utente "ab") rovinerebbe qualsiasi testo
const MIN_KNOWN_LENGTH = 3;

const AUTH_HEADER = /\b(authorization|proxy-authorization|cookie|set-cookie)\s*:[^\r\n]*/gi;
const BEARER = /\bBearer\s+[\w.~+/=-]+/gi;
const ANY_URL = /https?:\/\/[^\s"'<>]+/gi;
// Chiavi che portano un segreto: `code` e `user` sono i parametri del feed e del login GIANTS.
// Si parte dalla parola chiave, senza prefisso, e il suffisso è limitato a 64 caratteri: con
// `[\w-]*` prima e dopo, un testo come `token-token-…` faceva crescere il tempo in modo cubico (ReDoS).
const KEY_VALUE =
  /((?:token|password|passwd|secret|session|cookie)[\w-]{0,64}|\bcode|\buser|\busername|\bpwd)(\s*=\s*)("[^"]*"|'[^']*'|[^\s&;,"']+)/gi;
// Forma JSON o di oggetto (`"password": "x"`). Qui `code` manca: `code: 'ECONNREFUSED'` serve a capire l'errore
const KEY_COLON =
  /((?:token|password|passwd|secret)[\w-]{0,64}["']?\s*:\s*)("[^"]*"|'[^']*'|[^\s,}&]+)/gi;
const IPV4 = /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g;

/** Un valore può comparire così com'è o codificato in un indirizzo (`%20`, `+`). */
function variants(value: string): string[] {
  return [value, encodeURIComponent(value), new URLSearchParams({ v: value }).toString().slice(2)];
}

function knownValues(config?: Config): string[] {
  if (!config) return [];
  const values = sensitiveValues(config)
    .filter((value) => value.length >= MIN_KNOWN_LENGTH)
    .flatMap(variants);
  // I più lunghi per primi: l'origine intera va sostituita prima del solo host
  return [...new Set(values)].sort((a, b) => b.length - a.length);
}

/**
 * Toglie da un testo token, credenziali e indirizzi del server (P-04, §6.3).
 * Due livelli: i valori noti della configurazione (se passata) e i modelli riconoscibili da soli
 * (URL, `chiave=valore`, header di accesso, IPv4). Prudente per scelta: nasconde anche qualche
 * dato innocuo, per esempio una versione `1.0.0.0` sembra un IPv4. Serve per errori e log,
 * non per il contenuto dei log di gioco.
 */
export function redact(text: string, config?: Config): string {
  let result = text;
  // split/join e non replace: i segreti possono contenere `$`, che nel replace ha un significato
  for (const value of knownValues(config)) result = result.split(value).join(MASK);
  return result
    .replace(AUTH_HEADER, (_match, name: string) => `${name}: ${MASK}`)
    .replace(BEARER, `Bearer ${MASK}`)
    .replace(ANY_URL, ADDRESS_MASK)
    .replace(KEY_VALUE, (_match, key: string, sep: string) => `${key}${sep}${MASK}`)
    .replace(KEY_COLON, `$1${MASK}`)
    .replace(IPV4, ADDRESS_MASK);
}
