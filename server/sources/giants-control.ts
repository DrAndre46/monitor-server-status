// Comandi di scrittura sull'interfaccia web GIANTS (T-49; R-44, P-03, P-04, P-12; D-108, D-112;
// 02-design.md §6.5). È l'unico modulo che scrive sul server di gioco; la lettura sta in giants-web.ts.
// Riusa il login di giants-web.ts (D-78): ogni comando riceve la sessione già aperta.
// Solo le richieste di `COMMANDS` possono partire e ognuna passa da `assertAllowedCommand` prima di
// aprire la connessione: non esiste una funzione generica «invia richiesta» (P-12). Qui non ci sono né
// l'invio del form di configurazione né l'eliminazione dei log: P-12 li vieta, e un test lo verifica.
// Gli errori si scrivono da zero: mai indirizzo, utente, password, cookie, né il messaggio o la `cause`
// dell'errore di fetch, che possono contenerli (P-04). Questo modulo non scrive log.
// Nessun tentativo automatico: se una richiesta fallisce, l'errore sale a chi chiama (D-112).

import type { Config } from '../config';
import {
  GIANTS_TIMEOUT_MS,
  sessionCookieHeader,
  type GiantsDeps,
  type GiantsSession,
  type OutgoingRequest,
} from './giants-web';

// Codici di Node come ECONNREFUSED o UND_ERR_SOCKET: costanti, quindi sicuri da mostrare
const SAFE_CODE = /^[A-Z][A-Z0-9_]{1,40}$/;

/**
 * Quanto della risposta si legge per riconoscere la pagina di accesso. La pagina di accesso è piccola;
 * la pagina della partita pesa oltre 2 MB (elenco delle mod) e non serve leggerla tutta.
 */
const LOGIN_SCAN_BYTES = 64 * 1024;
// Come in parse-log-page.ts (V-11, D-80): la pagina di accesso reale si riconosce dal campo password
const LOGIN_FORM = /<input\b[^>]*\b(?:type\s*=\s*["']?password\b|name\s*=\s*["']?password\b)/i;

// --- Lista chiusa (§6.5, P-12) ----------------------------------------------------------------

export type ControlCommand = 'stopServer' | 'restartServer';

interface CommandTemplate {
  readonly method: 'POST';
  readonly path: string;
  /** Parametri dell'indirizzo con nome e valore fissi. */
  readonly query: Readonly<Record<string, string>>;
  /** Campi del corpo con nome e valore fissi: gli stessi che manda il pulsante della pagina GIANTS. */
  readonly fields: Readonly<Record<string, string>>;
}

const COMMAND_NAMES: readonly ControlCommand[] = ['stopServer', 'restartServer'];

/**
 * Le sole richieste di scrittura di T-49. Corpi e indirizzo copiano il form «configuration» della pagina
 * della partita in corso, che ha solo i due pulsanti Stop e Restart (campioni del 2026-12-04).
 */
const COMMANDS: Readonly<Record<ControlCommand, CommandTemplate>> = {
  stopServer: {
    method: 'POST',
    path: '/index.html',
    query: { lang: 'en' },
    fields: { stop_server: 'Stop' },
  },
  restartServer: {
    method: 'POST',
    path: '/index.html',
    query: { lang: 'en' },
    fields: { restart_server: 'Restart' },
  },
};

/**
 * Controlla che una richiesta sia esattamente una della lista chiusa: stessa origine di GIANTS_BASE_URL,
 * stesso metodo e percorso, parametri dell'indirizzo e campi del corpo identici, e nient'altro. Funzione
 * pura, non invia nulla; altrimenti lancia `FORBIDDEN_REQUEST`.
 */
export function assertAllowedCommand(
  request: OutgoingRequest,
  giantsBaseUrl: string,
): ControlCommand {
  const { url } = request;
  if (url.origin !== new URL(giantsBaseUrl).origin) forbid('origine diversa da GIANTS_BASE_URL');
  if (url.username !== '' || url.password !== '' || url.hash !== '') {
    forbid("credenziali o frammento nell'indirizzo");
  }
  // I due comandi hanno lo stesso metodo e percorso: li distingue il corpo
  const candidates = COMMAND_NAMES.filter(
    (candidate) =>
      COMMANDS[candidate].method === request.method && COMMANDS[candidate].path === url.pathname,
  );
  if (candidates.length === 0) forbid('metodo o percorso fuori dalla lista');
  const { body } = request;
  const name = candidates.find(
    (candidate) =>
      sameEntries(url.searchParams, COMMANDS[candidate].query) &&
      body !== null &&
      sameEntries(body, COMMANDS[candidate].fields),
  );
  if (name === undefined) forbid("parametri dell'indirizzo o campi del corpo diversi");
  return name;
}

function forbid(detail: string): never {
  throw new GiantsControlError('FORBIDDEN_REQUEST', { detail });
}

// Ogni coppia attesa una volta sola, con il suo valore; nessun'altra
function sameEntries(params: URLSearchParams, expected: Readonly<Record<string, string>>): boolean {
  const entries = [...params];
  const names = new Set(entries.map(([name]) => name));
  return (
    entries.length === Object.keys(expected).length &&
    names.size === entries.length &&
    entries.every(([name, value]) => Object.hasOwn(expected, name) && expected[name] === value)
  );
}

// --- Errori -----------------------------------------------------------------------------------

export type GiantsControlErrorReason =
  /** Richiesta fuori dalla lista chiusa: non è partita. */
  | 'FORBIDDEN_REQUEST'
  /** Nessuna risposta in tempo: il comando potrebbe essere partito lo stesso. */
  | 'TIMEOUT'
  | 'NETWORK'
  | 'HTTP_STATUS'
  /** Il server ha chiesto un reindirizzamento verso un altro host: non si segue mai (D-76). */
  | 'REDIRECT'
  /** Stato 401 o 403, oppure la pagina di accesso al posto della risposta: sessione rifiutata. */
  | 'LOGIN_FAILED';

interface GiantsControlErrorDetails {
  command?: ControlCommand;
  status?: number;
  code?: string | null;
  /** Solo testi fissi di questo modulo, mai dati ricevuti. */
  detail?: string;
}

const COMMAND_LABELS: Readonly<Record<ControlCommand, string>> = {
  stopServer: 'ferma la partita',
  restartServer: 'riavvia la partita',
};

/** Errore tipizzato dei comandi: l'endpoint lo traduce in GIANTS_LOGIN_FAILED, TIMEOUT o COMMAND_FAILED. */
export class GiantsControlError extends Error {
  readonly reason: GiantsControlErrorReason;
  /** Comando della lista che ha dato l'errore; `null` se non era ammesso. */
  readonly command: ControlCommand | null;
  readonly status: number | null;
  /** Codice dell'errore di rete (es. ECONNREFUSED), solo per NETWORK e se riconosciuto. */
  readonly code: string | null;

  constructor(reason: GiantsControlErrorReason, details: GiantsControlErrorDetails = {}) {
    const command = details.command ?? null;
    const status = details.status ?? null;
    const code = details.code ?? null;
    const where = command === null ? '' : ` (${COMMAND_LABELS[command]})`;
    super(`${errorText(reason, status, code, details.detail)}${where}`);
    this.name = 'GiantsControlError';
    this.reason = reason;
    this.command = command;
    this.status = status;
    this.code = code;
  }
}

function errorText(
  reason: GiantsControlErrorReason,
  status: number | null,
  code: string | null,
  detail = '',
): string {
  switch (reason) {
    case 'FORBIDDEN_REQUEST':
      return `Comando all'interfaccia GIANTS non ammesso e non inviato: ${detail}`;
    case 'TIMEOUT':
      return 'Interfaccia GIANTS: nessuna risposta al comando entro il tempo massimo';
    case 'NETWORK':
      return `Interfaccia GIANTS non raggiungibile: errore di rete${code === null ? '' : ` (${code})`}`;
    case 'HTTP_STATUS':
      return `L'interfaccia GIANTS ha risposto al comando con lo stato HTTP ${String(status)}`;
    case 'REDIRECT':
      return `L'interfaccia GIANTS ha risposto al comando con un reindirizzamento verso un altro indirizzo (stato HTTP ${String(status)}), non seguito`;
    case 'LOGIN_FAILED':
      return `Comando rifiutato dall'interfaccia GIANTS: sessione non valida${status === null ? '' : ` (stato HTTP ${String(status)})`}`;
  }
}

// --- Comandi ----------------------------------------------------------------------------------

/** Ferma la partita (R-44, D-108). Con la sessione di `login`; non si riprova mai da soli. */
export function stopServer(
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  deps: GiantsDeps = {},
): Promise<void> {
  return send('stopServer', config, session, deps);
}

/** Riavvia la partita (R-44, D-108). Con la sessione di `login`; non si riprova mai da soli. */
export function restartServer(
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  deps: GiantsDeps = {},
): Promise<void> {
  return send('restartServer', config, session, deps);
}

/**
 * Invia un comando della lista chiusa e ne legge l'esito, tutto entro il timeout. `assertAllowedCommand`
 * viene prima di `fetch`: una richiesta non ammessa non parte mai.
 */
async function send(
  name: ControlCommand,
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  deps: GiantsDeps,
): Promise<void> {
  const template = COMMANDS[name];
  const url = new URL(template.path, config.giantsBaseUrl);
  for (const [key, value] of Object.entries(template.query)) url.searchParams.append(key, value);
  const request: OutgoingRequest = {
    method: template.method,
    url,
    body: new URLSearchParams(template.fields),
  };
  assertAllowedCommand(request, config.giantsBaseUrl);

  const doFetch = deps.fetch ?? fetch;
  // AbortController + setTimeout, come in giants-web.ts: il timeout vale anche per la lettura della risposta
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? GIANTS_TIMEOUT_MS);
  try {
    const headers = new Headers();
    const cookieHeader = sessionCookieHeader(session);
    if (cookieHeader !== null) headers.set('Cookie', cookieHeader);
    // `manual`: nessun reindirizzamento si segue, nemmeno sullo stesso host (D-76)
    const response = await doFetch(request.url, {
      method: request.method,
      headers,
      body: request.body,
      redirect: 'manual',
      signal: controller.signal,
    });
    await checkResponse(response, name, request.url);
  } catch (error) {
    throw toControlError(error, controller.signal, name);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Esito di un comando: 2xx o reindirizzamento sullo stesso host (si legge solo lo stato, la destinazione
 * non si chiede mai) valgono «inviato». Lo stato vero della partita lo dà poi il feed, non questa
 * risposta (R-44). Una pagina di accesso al posto della risposta vuol dire sessione non valida.
 */
async function checkResponse(response: Response, name: ControlCommand, url: URL): Promise<void> {
  const { status } = response;
  if (status === 401 || status === 403) {
    await discardBody(response);
    throw new GiantsControlError('LOGIN_FAILED', { command: name, status });
  }
  if (response.type === 'opaqueredirect' || (status >= 300 && status < 400)) {
    await discardBody(response);
    if (
      response.type === 'opaqueredirect' ||
      pointsElsewhere(response.headers.get('Location'), url)
    ) {
      throw new GiantsControlError('REDIRECT', { command: name, status });
    }
    return;
  }
  if (!response.ok) {
    await discardBody(response);
    throw new GiantsControlError('HTTP_STATUS', { command: name, status });
  }
  if (LOGIN_FORM.test(await readPrefix(response, LOGIN_SCAN_BYTES))) {
    throw new GiantsControlError('LOGIN_FAILED', { command: name });
  }
}

// Una destinazione illeggibile conta come un altro host
function pointsElsewhere(location: string | null, url: URL): boolean {
  if (location === null) return false;
  try {
    return new URL(location, url).origin !== url.origin;
  } catch {
    return true;
  }
}

/** Legge solo i primi `limit` byte e chiude la connessione: il resto della pagina non serve. */
async function readPrefix(response: Response, limit: number): Promise<string> {
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (bytes < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    bytes += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  const joined = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(joined);
}

// Il corpo non letto va chiuso, altrimenti la connessione resta occupata fino al timeout
async function discardBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

function toControlError(
  error: unknown,
  signal: AbortSignal,
  name: ControlCommand,
): GiantsControlError {
  if (error instanceof GiantsControlError) return error;
  // Qualunque errore dopo lo scadere del timeout è un timeout, anche se arriva dalla lettura della risposta
  if (signal.aborted) return new GiantsControlError('TIMEOUT', { command: name });
  return new GiantsControlError('NETWORK', { command: name, code: networkCode(error) });
}

// fetch di Node mette il codice in `cause.code`; si tiene solo se ha la forma di un codice
function networkCode(error: unknown): string | null {
  const cause = error instanceof Error ? error.cause : undefined;
  const code: unknown =
    typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined;
  return typeof code === 'string' && SAFE_CODE.test(code) ? code : null;
}
