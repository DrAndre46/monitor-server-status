// Lettura del feed dell'interfaccia GIANTS (T-09; R-10, R-13, P-04; 02-design.md §4.1, §6.4; D-53)
// e dell'immagine della mappa (T-14; R-12; D-62), più il salvataggio `careerSavegame` (T-26; R-32, R-33; V-10).
// Solo I/O: il testo del feed lo analizza `parseFeed` di core/, quello del salvataggio `parseSavegame`.
// L'indirizzo contiene il codice del feed: gli errori si scrivono qui da zero e non riportano mai
// messaggio o `cause` dell'errore di fetch, che possono contenere host, porta o l'URL intero.

import type { Config } from '../config';

/** Timeout dell'intera lettura, download compreso (§4.1). */
export const FEED_TIMEOUT_MS = 5000;
/** Limite della risposta, come per l'interfaccia GIANTS (§6.4, D-53): il feed pesa circa 215 KB. */
export const FEED_MAX_BYTES = 8 * 1024 * 1024;
/** Limite dell'immagine della mappa: Vercel non invia risposte oltre circa 4,5 MB (D-62). */
export const MAP_MAX_BYTES = 4 * 1024 * 1024;

const FEED_PATH = '/feed/dedicated-server-stats.xml';
const MAP_PATH = '/feed/dedicated-server-stats-map.jpg';
// Richiesta del salvataggio (V-10): la forma dei link dei feed GIANTS (FS19/22), che Andrea ha provato nel browser il
// 2026-11-13 e risponde con il salvataggio; dalle funzioni di Vercel si vedrà alla prima analisi dalla Preview.
// Indirizzo e parametri stanno solo qui, così un cambio tocca due righe. Il codice del feed è lo stesso di feed e mappa.
const SAVEGAME_PATH = '/feed/dedicated-server-savegame.html';
const SAVEGAME_PARAMS = { file: 'careerSavegame' };
// Dimensione e qualità di R-12: il peso dell'immagine si annota al primo deploy (V-8)
const MAP_PARAMS = { quality: '60', size: '512' };
// Ogni JPG inizia con questi byte (inizio immagine FF D8, poi un altro marcatore FF)
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];
// Codici di Node come ECONNREFUSED o UND_ERR_SOCKET: costanti, quindi sicuri da mostrare nei log
const SAFE_CODE = /^[A-Z][A-Z0-9_]{1,40}$/;

export interface FeedResult {
  /** Testo del feed così come arriva, BOM iniziale compreso. */
  xml: string;
  /** Millisecondi fino all'arrivo delle intestazioni HTTP: è il ripiego del ping (R-13, D-53). */
  responseMs: number;
}

export type FeedErrorReason =
  'TIMEOUT' | 'NETWORK' | 'HTTP_STATUS' | 'REDIRECT' | 'TOO_LARGE' | 'NOT_JPEG';

interface FeedErrorDetails {
  status?: number;
  code?: string | null;
  /** Limite superato, solo per TOO_LARGE: il feed e la mappa ne hanno uno diverso. */
  maxBytes?: number;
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
    super(feedErrorMessage(reason, status, code, details.maxBytes ?? FEED_MAX_BYTES));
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
  maxBytes: number,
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
      return `Risposta del feed oltre il limite di ${String(maxBytes / (1024 * 1024))} MB`;
    case 'NOT_JPEG':
      return "Il feed non ha restituito un'immagine JPG";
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
  const { bytes, responseMs } = await fetchLimited(feedUrl(config), FEED_MAX_BYTES, deps);
  // `ignoreBOM`: il BOM resta nel testo, come lo manda il server; parseFeed lo tollera
  return { xml: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes), responseMs };
}

/**
 * Legge il salvataggio `careerSavegame` dal feed web (R-33, D-70; richiesta verificata nel browser, V-10).
 * Restituisce il testo così come arriva, BOM compreso: `parseSavegame` lo tollera. Stesse protezioni del feed:
 * timeout, nessun reindirizzamento, risposta massima di 8 MB; in caso di problemi lancia sempre un `FeedError`.
 */
export async function fetchSavegame(
  config: Pick<Config, 'giantsBaseUrl' | 'feedToken'>,
  deps: FeedDeps = {},
): Promise<string> {
  const { bytes } = await fetchLimited(savegameUrl(config), FEED_MAX_BYTES, deps);
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
}

/** Legge l'immagine della mappa (R-12, D-62): restituisce solo un JPG, altrimenti un `FeedError`. */
export async function fetchMap(
  config: Pick<Config, 'giantsBaseUrl' | 'feedToken'>,
  deps: FeedDeps = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const { bytes } = await fetchLimited(mapUrl(config), MAP_MAX_BYTES, deps);
  // Senza la firma potrebbe essere una pagina di errore con stato 200: non va mostrata né tenuta
  if (!JPEG_SIGNATURE.every((byte, index) => bytes[index] === byte)) {
    throw new FeedError('NOT_JPEG');
  }
  return bytes;
}

interface LimitedResult {
  bytes: Uint8Array<ArrayBuffer>;
  /** Millisecondi fino all'arrivo delle intestazioni HTTP (D-53). */
  responseMs: number;
}

/** Parte comune di feed e mappa: timeout, nessun reindirizzamento e limite della risposta (§6.4). */
async function fetchLimited(url: URL, maxBytes: number, deps: FeedDeps): Promise<LimitedResult> {
  const doFetch = deps.fetch ?? fetch;
  const now = deps.now ?? (() => performance.now());
  // AbortController + setTimeout, e non AbortSignal.timeout: così il timeout vale anche per il
  // download e i test lo controllano con i timer finti
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? FEED_TIMEOUT_MS);
  const start = now();
  try {
    // `manual`: un reindirizzamento non si segue (§6.4), così l'URL con il codice non va altrove
    const response = await doFetch(url, { redirect: 'manual', signal: controller.signal });
    const responseMs = now() - start;
    await rejectUnlessOk(response);
    return { bytes: await readLimited(response, maxBytes), responseMs };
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

function savegameUrl(config: Pick<Config, 'giantsBaseUrl' | 'feedToken'>): URL {
  const url = new URL(SAVEGAME_PATH, config.giantsBaseUrl);
  url.searchParams.set('code', config.feedToken);
  for (const [name, value] of Object.entries(SAVEGAME_PARAMS)) url.searchParams.set(name, value);
  return url;
}

function mapUrl(config: Pick<Config, 'giantsBaseUrl' | 'feedToken'>): URL {
  const url = new URL(MAP_PATH, config.giantsBaseUrl);
  url.searchParams.set('code', config.feedToken);
  for (const [name, value] of Object.entries(MAP_PARAMS)) url.searchParams.set(name, value);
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

/** Legge il corpo un pezzo alla volta e si ferma appena supera il limite, senza scaricarlo tutto. */
async function readLimited(response: Response, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(response.headers.get('Content-Length')) > maxBytes) {
    await discardBody(response);
    throw new FeedError('TOO_LARGE', { maxBytes });
  }
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return joinChunks(chunks, bytes);
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new FeedError('TOO_LARGE', { maxBytes });
    }
    chunks.push(value);
  }
}

// Un solo blocco di byte: il testo del feed si decodifica tutto insieme, anche se un carattere
// è diviso tra due pezzi
function joinChunks(chunks: readonly Uint8Array[], length: number): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return joined;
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
