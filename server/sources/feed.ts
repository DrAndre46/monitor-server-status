// Lettura del feed dell'interfaccia GIANTS (T-09; R-10, R-13, P-04; 02-design.md §4.1, §6.4; D-53).
// Solo I/O: restituisce il testo grezzo, che T-10 analizza con `parseFeed` di core/.
// L'indirizzo contiene il codice del feed: gli errori si scrivono qui da zero e non riportano mai
// messaggio o `cause` dell'errore di fetch, che possono contenere host, porta o l'URL intero.

import type { Config } from '../config';

/** Timeout dell'intera lettura, download compreso (§4.1). */
export const FEED_TIMEOUT_MS = 5000;
/** Limite della risposta, come per l'interfaccia GIANTS (§6.4, D-53): il feed pesa circa 215 KB. */
export const FEED_MAX_BYTES = 8 * 1024 * 1024;

const FEED_PATH = '/feed/dedicated-server-stats.xml';
// Codici di Node come ECONNREFUSED o UND_ERR_SOCKET: costanti, quindi sicuri da mostrare nei log
const SAFE_CODE = /^[A-Z][A-Z0-9_]{1,40}$/;

export interface FeedResult {
  /** Testo del feed così come arriva, BOM iniziale compreso. */
  xml: string;
  /** Millisecondi fino all'arrivo delle intestazioni HTTP: è il ripiego del ping (R-13, D-53). */
  responseMs: number;
}

export type FeedErrorReason = 'TIMEOUT' | 'NETWORK' | 'HTTP_STATUS' | 'REDIRECT' | 'TOO_LARGE';

interface FeedErrorDetails {
  status?: number;
  code?: string | null;
}

/** Errore tipizzato della lettura del feed: T-10 decide lo stato del server in base a `reason`. */
export class FeedError extends Error {
  readonly reason: FeedErrorReason;
  /** Stato HTTP ricevuto, solo per HTTP_STATUS e REDIRECT. */
  readonly status: number | null;
  /** Codice dell'errore di rete (es. ECONNREFUSED), solo per NETWORK e se riconosciuto. */
  readonly code: string | null;

  constructor(reason: FeedErrorReason, details: FeedErrorDetails = {}) {
    const status = details.status ?? null;
    const code = details.code ?? null;
    super(feedErrorMessage(reason, status, code));
    this.name = 'FeedError';
    this.reason = reason;
    this.status = status;
    this.code = code;
  }
}

function feedErrorMessage(
  reason: FeedErrorReason,
  status: number | null,
  code: string | null,
): string {
  switch (reason) {
    case 'TIMEOUT':
      return 'Feed non raggiungibile: nessuna risposta entro il tempo massimo';
    case 'NETWORK':
      return `Feed non raggiungibile: errore di rete${code === null ? '' : ` (${code})`}`;
    case 'HTTP_STATUS':
      return `Il feed ha risposto con lo stato HTTP ${String(status)}`;
    case 'REDIRECT':
      return `Il feed ha chiesto un reindirizzamento (stato HTTP ${String(status)}), non seguito`;
    case 'TOO_LARGE':
      return 'Risposta del feed oltre il limite di 8 MB';
  }
}

/** Dipendenze sostituibili nei test: nessun test contatta il feed vero. */
export interface FeedDeps {
  fetch?: typeof fetch;
  now?: () => number;
  timeoutMs?: number;
}

/** Legge il feed; in caso di problemi lancia sempre un `FeedError`, mai l'errore originale. */
export async function fetchFeed(
  config: Pick<Config, 'giantsBaseUrl' | 'feedToken'>,
  deps: FeedDeps = {},
): Promise<FeedResult> {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? (() => performance.now());
  // AbortController + setTimeout, e non AbortSignal.timeout: così il timeout vale anche per il
  // download e i test lo controllano con i timer finti
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? FEED_TIMEOUT_MS);
  const start = now();
  try {
    // `manual`: un reindirizzamento non si segue (§6.4), così l'URL con il codice non va altrove
    const response = await doFetch(feedUrl(config), {
      redirect: 'manual',
      signal: controller.signal,
    });
    const responseMs = now() - start;
    await rejectUnlessOk(response);
    return { xml: await readLimited(response), responseMs };
  } catch (error) {
    throw toFeedError(error, controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

function feedUrl(config: Pick<Config, 'giantsBaseUrl' | 'feedToken'>): URL {
  const url = new URL(FEED_PATH, config.giantsBaseUrl);
  url.searchParams.set('code', config.feedToken);
  return url;
}

async function rejectUnlessOk(response: Response): Promise<void> {
  if (response.ok) return;
  await discardBody(response);
  // In Node `manual` restituisce la risposta 3xx; `opaqueredirect` (stato 0) è la forma dei browser
  const isRedirect =
    response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400);
  throw new FeedError(isRedirect ? 'REDIRECT' : 'HTTP_STATUS', { status: response.status });
}

/** Legge il corpo un pezzo alla volta e si ferma appena supera il limite, senza tenerlo tutto. */
async function readLimited(response: Response): Promise<string> {
  if (Number(response.headers.get('Content-Length')) > FEED_MAX_BYTES) {
    await discardBody(response);
    throw new FeedError('TOO_LARGE');
  }
  if (response.body === null) return '';
  const reader = response.body.getReader();
  // `ignoreBOM`: il BOM resta nel testo, come lo manda il server; parseFeed lo tollera
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  let text = '';
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > FEED_MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw new FeedError('TOO_LARGE');
    }
    text += decoder.decode(value, { stream: true });
  }
}

// Il corpo non letto va chiuso, altrimenti la connessione resta occupata fino al timeout
async function discardBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

function toFeedError(error: unknown, signal: AbortSignal): FeedError {
  if (error instanceof FeedError) return error;
  // Qualunque errore dopo lo scadere del timeout è un timeout, anche se arriva dal download
  if (signal.aborted) return new FeedError('TIMEOUT');
  return new FeedError('NETWORK', { code: networkCode(error) });
}

// fetch di Node mette il codice in `cause.code`; si tiene solo se ha la forma di un codice
function networkCode(error: unknown): string | null {
  const cause = error instanceof Error ? error.cause : undefined;
  const code: unknown =
    typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined;
  return typeof code === 'string' && SAFE_CODE.test(code) ? code : null;
}
