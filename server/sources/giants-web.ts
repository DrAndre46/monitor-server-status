// Client dell'interfaccia web GIANTS: login admin, pagina dei log, pagina iniziale e pagina Mod (T-16, T-50,
// T-51, T-52; R-40, R-44, R-45, P-03, P-04, P-12; D-36, D-76; 02-design.md §6.4). È l'unico modulo che usa le
// credenziali admin.
// Sola lettura: si possono inviare soltanto le cinque richieste di `ALLOWED_REQUESTS` e ognuna passa
// da `assertAllowedRequest` prima di aprire la connessione. Non esiste una funzione generica
// «invia richiesta» (P-12).
// Gli errori si scrivono qui da zero: mai indirizzo, utente, password, cookie, né il messaggio o la
// `cause` dell'errore di fetch, che possono contenerli (P-04). Questo modulo non scrive log.

import {
  HomePageParseError,
  parseHomePage,
  type HomePage,
} from '../../core/giants/parse-home-page';
import {
  ModHubCatalogParseError,
  parseModHubCatalog,
  type ModHubCatalog,
} from '../../core/giants/parse-modhub-catalog';
import {
  ModsPageParseError,
  parseModsPage,
  type ModsPage,
} from '../../core/giants/parse-mods-page';
import { LogPageParseError, parseLogPage, type ParsedLogPage } from '../../core/log/parse-log-page';
import type { Config } from '../config';
import { formFetch } from './form-fetch';
import { GIANTS_USER_AGENT } from './giants-agent';

/** Timeout di ogni richiesta, download compreso (§6.4). */
export const GIANTS_TIMEOUT_MS = 8000;
/** Limite della risposta (§6.4): un log di sessione pesa circa 0,7–0,9 MB. */
export const GIANTS_MAX_BYTES = 8 * 1024 * 1024;
/**
 * La pagina Mod pesa quasi 5 MB con circa mille mod (campione del 5/12, catalogo ModHub compreso) e cresce con
 * ogni mod aggiunta: ha un tempo e un limite suoi, più larghi (T-51).
 */
export const GIANTS_MODS_TIMEOUT_MS = 25_000;
export const GIANTS_MODS_MAX_BYTES = 16 * 1024 * 1024;

// Codici di Node come ECONNREFUSED o UND_ERR_SOCKET: costanti, quindi sicuri da mostrare
const SAFE_CODE = /^[A-Z][A-Z0-9_]{1,40}$/;

// --- Lista chiusa (§6.4, P-12) ----------------------------------------------------------------

type AllowedName = 'login' | 'logsPage' | 'homePage' | 'modsPage' | 'modHubPage';

interface AllowedRequest {
  readonly method: 'GET';
  readonly path: string;
  /** Parametri dell'indirizzo con nome e valore fissi. */
  readonly query: Readonly<Record<string, string>>;
  /** Parametri dell'indirizzo con le credenziali (solo login): nome fisso, valore dalle env. */
  readonly credentialParams: readonly string[];
  /** Parametri facoltativi: nome fisso, valore con la forma data (per il catalogo ModHub: numeri). */
  readonly optionalParams?: Readonly<Record<string, RegExp>>;
}

const ALLOWED_NAMES: readonly AllowedName[] = [
  'login',
  'logsPage',
  'homePage',
  'modsPage',
  'modHubPage',
];

/**
 * Le sole richieste che il sito può fare con l'account admin. Il login copia il link del
 * pannello, `login=true` compreso: il `POST` con le credenziali nel corpo non apriva la sessione
 * (prova reale del 2026-11-11, D-78).
 */
const ALLOWED_REQUESTS: Readonly<Record<AllowedName, AllowedRequest>> = {
  login: {
    method: 'GET',
    path: '/index.html',
    query: { login: 'true' },
    credentialParams: ['username', 'password'],
  },
  logsPage: { method: 'GET', path: '/logs.html', query: { lang: 'en' }, credentialParams: [] },
  // Pagina iniziale: dice se la partita è ferma e con quali impostazioni partirebbe (T-50, R-44)
  homePage: { method: 'GET', path: '/index.html', query: { lang: 'en' }, credentialParams: [] },
  // Pagina Mod: tutte le mod del server, attive e non, con i blocchi di GIANTS (T-51, R-45)
  modsPage: { method: 'GET', path: '/mods.html', query: { lang: 'en' }, credentialParams: [] },
  // La stessa pagina con il catalogo ModHub di una categoria e di una pagina (T-52, D-120): come lo script della
  // pagina, `category` e `page` sono numeri nell'indirizzo. Viene dopo `modsPage`: senza i due parametri vale quella
  modHubPage: {
    method: 'GET',
    path: '/mods.html',
    query: { lang: 'en' },
    credentialParams: [],
    optionalParams: { category: /^[1-9]\d?$/, page: /^[1-9]\d{0,3}$/ },
  },
};

/** Una richiesta da controllare: metodo, indirizzo e corpo (nessuna richiesta ammessa ne ha). */
export interface OutgoingRequest {
  readonly method: string;
  readonly url: URL;
  readonly body: URLSearchParams | null;
}

/**
 * Controlla che una richiesta sia esattamente una della lista chiusa: stessa origine di
 * GIANTS_BASE_URL, stesso metodo e percorso, nessun corpo, parametri fissi identici e, per il
 * login, i soli parametri delle credenziali. Funzione pura, non invia nulla (D-76); altrimenti
 * lancia `FORBIDDEN_REQUEST`.
 */
export function assertAllowedRequest(request: OutgoingRequest, giantsBaseUrl: string): AllowedName {
  const { url } = request;
  if (url.origin !== new URL(giantsBaseUrl).origin) forbid('origine diversa da GIANTS_BASE_URL');
  if (url.username !== '' || url.password !== '' || url.hash !== '') {
    forbid("credenziali o frammento nell'indirizzo");
  }
  // Il login e la pagina iniziale hanno lo stesso metodo e percorso: li distinguono i parametri
  const candidates = ALLOWED_NAMES.filter(
    (candidate) =>
      ALLOWED_REQUESTS[candidate].method === request.method &&
      ALLOWED_REQUESTS[candidate].path === url.pathname,
  );
  if (candidates.length === 0) forbid('metodo o percorso fuori dalla lista');
  if (request.body !== null) forbid('corpo non ammesso');
  const name = candidates.find((candidate) =>
    sameParams(url.searchParams, ALLOWED_REQUESTS[candidate]),
  );
  if (name === undefined) forbid("parametri dell'indirizzo diversi");
  return name;
}

function forbid(detail: string): never {
  throw new GiantsWebError('FORBIDDEN_REQUEST', { detail });
}

// Ogni parametro atteso una volta sola: i fissi con il loro valore, le credenziali con un valore qualunque, i
// facoltativi con un valore della forma data; nessun altro. I fissi e le credenziali ci sono sempre
function sameParams(params: URLSearchParams, allowed: AllowedRequest): boolean {
  const entries = [...params];
  const names = new Set(entries.map(([name]) => name));
  if (names.size !== entries.length) return false;
  const optional = allowed.optionalParams ?? {};
  const required = [...Object.keys(allowed.query), ...allowed.credentialParams];
  return (
    required.every((name) => names.has(name)) &&
    entries.every(([name, value]) => {
      if (Object.hasOwn(allowed.query, name)) return allowed.query[name] === value;
      if (Object.hasOwn(optional, name)) return optional[name]?.test(value) === true;
      return allowed.credentialParams.includes(name);
    })
  );
}

// Prima i parametri fissi, poi le credenziali: lo stesso ordine del link del pannello (D-78)
function buildUrl(
  giantsBaseUrl: string,
  allowed: AllowedRequest,
  credentials: Readonly<Record<string, string>> = {},
  extra: Readonly<Record<string, string>> = {},
): URL {
  const url = new URL(allowed.path, giantsBaseUrl);
  for (const [name, value] of Object.entries(allowed.query)) url.searchParams.append(name, value);
  for (const [name, value] of Object.entries(credentials)) url.searchParams.append(name, value);
  // I facoltativi (catalogo ModHub) li controlla `assertAllowedRequest` come ogni altro parametro
  for (const [name, value] of Object.entries(extra)) url.searchParams.append(name, value);
  return url;
}

// --- Errori -----------------------------------------------------------------------------------

export type GiantsWebErrorReason =
  /** Richiesta fuori dalla lista chiusa: non è partita. */
  | 'FORBIDDEN_REQUEST'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'HTTP_STATUS'
  /** Il server ha chiesto un reindirizzamento: non si segue mai (D-76). */
  | 'REDIRECT'
  | 'TOO_LARGE'
  /** Stato 401 o 403, oppure la pagina di accesso al posto dei log (§6.4). */
  | 'LOGIN_FAILED'
  /** La risposta non è la pagina attesa (log o pagina iniziale). */
  | 'UNEXPECTED_PAGE'
  /** La pagina iniziale ha il form di avvio, ma con campi mancanti, sconosciuti o fuori forma (V-14). */
  | 'UNEXPECTED_FORM';

interface GiantsWebErrorDetails {
  request?: AllowedName;
  status?: number;
  code?: string | null;
  /** Solo testi fissi e nomi di campo ripuliti, mai dati ricevuti. */
  detail?: string;
}

const REQUEST_LABELS: Readonly<Record<AllowedName, string>> = {
  login: 'login',
  logsPage: 'pagina dei log',
  homePage: 'pagina iniziale',
  modsPage: 'pagina delle mod',
  modHubPage: 'catalogo ModHub',
};

/** Errore tipizzato del client: T-22 lo traduce in GIANTS_LOGIN_FAILED, LOG_UNAVAILABLE o TIMEOUT. */
export class GiantsWebError extends Error {
  readonly reason: GiantsWebErrorReason;
  /** Richiesta della lista che ha dato l'errore; `null` se non era ammessa. */
  readonly request: AllowedName | null;
  /** Stato HTTP ricevuto, solo per HTTP_STATUS, REDIRECT e LOGIN_FAILED da 401 o 403. */
  readonly status: number | null;
  /** Codice dell'errore di rete (es. ECONNREFUSED), solo per NETWORK e se riconosciuto. */
  readonly code: string | null;
  /** Motivo scritto dal parser per UNEXPECTED_PAGE e UNEXPECTED_FORM: testo fisso, mai dati ricevuti (D-123). */
  readonly detail: string | null;

  constructor(reason: GiantsWebErrorReason, details: GiantsWebErrorDetails = {}) {
    const request = details.request ?? null;
    const status = details.status ?? null;
    const code = details.code ?? null;
    const where = request === null ? '' : ` (${REQUEST_LABELS[request]})`;
    super(`${errorText(reason, status, code, details.detail)}${where}`);
    this.name = 'GiantsWebError';
    this.reason = reason;
    this.request = request;
    this.status = status;
    this.code = code;
    this.detail = details.detail ?? null;
  }
}

function errorText(
  reason: GiantsWebErrorReason,
  status: number | null,
  code: string | null,
  detail = '',
): string {
  switch (reason) {
    case 'FORBIDDEN_REQUEST':
      return `Richiesta all'interfaccia GIANTS non ammessa e non inviata: ${detail}`;
    case 'TIMEOUT':
      return 'Interfaccia GIANTS non raggiungibile: nessuna risposta entro il tempo massimo';
    case 'NETWORK':
      return `Interfaccia GIANTS non raggiungibile: errore di rete${code === null ? '' : ` (${code})`}`;
    case 'HTTP_STATUS':
      return `L'interfaccia GIANTS ha risposto con lo stato HTTP ${String(status)}`;
    case 'REDIRECT':
      return `L'interfaccia GIANTS ha chiesto un reindirizzamento (stato HTTP ${String(status)}), non seguito`;
    case 'TOO_LARGE':
      return "Risposta dell'interfaccia GIANTS oltre il limite di dimensione";
    case 'LOGIN_FAILED':
      return `Accesso all'interfaccia GIANTS rifiutato${status === null ? '' : ` (stato HTTP ${String(status)})`}`;
    case 'UNEXPECTED_PAGE':
      return `La pagina dell'interfaccia GIANTS non ha il formato atteso${detail === '' ? '' : `: ${detail}`}`;
    case 'UNEXPECTED_FORM':
      return `Il form di avvio dell'interfaccia GIANTS non ha i campi attesi${detail === '' ? '' : `: ${detail}`}`;
  }
}

// --- Sessione ---------------------------------------------------------------------------------

/** Nome e attributi di un cookie ricevuto al login, senza il valore (P-04). */
export interface CookieInfo {
  readonly name: string;
  /** Per esempio `Path=/`, `Max-Age=3600`, `HttpOnly`; di `Domain` resta solo il nome (è l'host). */
  readonly attributes: readonly string[];
}

/** Sessione admin GIANTS ottenuta con `login`: vive solo nella memoria della funzione (§6.4). */
class GiantsSession {
  /** Cookie ricevuti, senza valori; vuoto se il server non ne manda. */
  readonly cookies: readonly CookieInfo[];

  constructor(cookies: readonly CookieInfo[], cookieHeader: string | null) {
    this.cookies = cookies;
    if (cookieHeader !== null) sessionCookies.set(this, cookieHeader);
  }
}

export type { GiantsSession };

// I valori dei cookie stanno fuori dall'oggetto sessione: stamparlo, serializzarlo o ispezionarlo
// non li mostra mai (P-04). Solo questo modulo li legge, per mandarli con `logsPage`.
const sessionCookies = new WeakMap<GiantsSession, string>();

/**
 * L'header `Cookie` della sessione, solo per `giants-control.ts`, che ne ha bisogno per mandare i comandi
 * con la stessa sessione (§6.5). Il valore non va mai in un log, in un errore o in una risposta (P-04).
 */
export function sessionCookieHeader(session: GiantsSession): string | null {
  return sessionCookies.get(session) ?? null;
}

const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
// Attributi mostrati con il valore; gli altri solo per nome (`Domain` contiene l'host, P-04)
const SHOWN_WITH_VALUE: ReadonlySet<string> = new Set(['path', 'expires', 'max-age', 'samesite']);

/** Legge i `Set-Cookie` del login: l'header `Cookie` da rimandare e la loro descrizione senza valori. */
function readCookies(response: Response): { infos: CookieInfo[]; header: string | null } {
  // Per nome: se il server manda due volte lo stesso cookie vale l'ultimo, come in un browser
  const received = new Map<string, { value: string; info: CookieInfo }>();
  for (const line of response.headers.getSetCookie()) {
    const [pair = '', ...attributes] = line.split(';').map((part) => part.trim());
    const equals = pair.indexOf('=');
    const name = pair.slice(0, Math.max(equals, 0)).trim();
    if (!TOKEN.test(name)) continue;
    const shown = attributes.map(describeAttribute).filter((text) => text !== null);
    received.set(name, { value: pair.slice(equals + 1).trim(), info: { name, attributes: shown } });
  }
  const cookies = [...received];
  return {
    infos: cookies.map(([, cookie]) => cookie.info),
    header:
      cookies.length === 0
        ? null
        : cookies.map(([name, cookie]) => `${name}=${cookie.value}`).join('; '),
  };
}

function describeAttribute(attribute: string): string | null {
  const equals = attribute.indexOf('=');
  const name = (equals < 0 ? attribute : attribute.slice(0, equals)).trim();
  if (!TOKEN.test(name)) return null;
  return equals >= 0 && SHOWN_WITH_VALUE.has(name.toLowerCase()) ? attribute : name;
}

// --- Richieste --------------------------------------------------------------------------------

/** Dipendenze sostituibili nei test: nessun test contatta l'interfaccia vera. */
export interface GiantsDeps {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** Pagina dei log letta e analizzata (T-34), con la dimensione del log. */
export interface LogsPage extends ParsedLogPage {
  /** Byte del testo del log in UTF-8: la dimensione da mostrare dopo l'analisi (R-40). */
  sizeBytes: number;
}

/**
 * Entra nell'interfaccia GIANTS con l'account admin (§6.4) e restituisce la sessione.
 * Non sa dire se le credenziali sono giuste: lo dice `logsPage`, che con la pagina di accesso
 * al posto dei log dà `LOGIN_FAILED` (V-11, D-80).
 */
export async function login(
  config: Pick<Config, 'giantsBaseUrl' | 'giantsWebUser' | 'giantsWebPassword'>,
  deps: GiantsDeps = {},
): Promise<GiantsSession> {
  const allowed = ALLOWED_REQUESTS.login;
  const request: OutgoingRequest = {
    method: allowed.method,
    // Come nel link del pannello la password sta nell'indirizzo (D-78): per questo l'indirizzo
    // non entra mai in un errore e questo modulo non scrive log (§6.4, P-04)
    url: buildUrl(config.giantsBaseUrl, allowed, {
      username: config.giantsWebUser,
      password: config.giantsWebPassword,
    }),
    body: null,
  };
  return exchange(request, config, null, deps, async (response) => {
    await discardBody(response);
    const error = statusError(response, 'login', request.url);
    if (error !== null) throw error;
    const { infos, header } = readCookies(response);
    return new GiantsSession(infos, header);
  });
}

/** Legge la pagina dei log con la sessione di `login` e ne ricava file, `logActive` e testo. */
export async function logsPage(
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  deps: GiantsDeps = {},
): Promise<LogsPage> {
  const allowed = ALLOWED_REQUESTS.logsPage;
  const request: OutgoingRequest = {
    method: allowed.method,
    url: buildUrl(config.giantsBaseUrl, allowed),
    body: null,
  };
  const cookieHeader = sessionCookies.get(session) ?? null;
  return exchange(request, config, cookieHeader, deps, async (response) => {
    const error = statusError(response, 'logsPage', request.url);
    if (error !== null) {
      await discardBody(response);
      throw error;
    }
    const html = new TextDecoder('utf-8').decode(await readLimited(response, 'logsPage'));
    return readLogsPage(html);
  });
}

/** Quanto della pagina iniziale si legge: il form di configurazione sta nei primi 30 KB (campioni del 2026-12). */
const HOME_PREFIX_BYTES = 256 * 1024;

/**
 * Legge la pagina iniziale con la sessione di `login` (T-50): `RUNNING` se il form ha Stop e Restart,
 * `STOPPED` con i campi da mandare se ha Start. Non si legge tutta: la pagina pesa oltre 2 MB per l'elenco
 * delle mod e il form sta all'inizio.
 */
export async function homePage(
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  deps: GiantsDeps = {},
): Promise<HomePage> {
  const allowed = ALLOWED_REQUESTS.homePage;
  const request: OutgoingRequest = {
    method: allowed.method,
    url: buildUrl(config.giantsBaseUrl, allowed),
    body: null,
  };
  const cookieHeader = sessionCookies.get(session) ?? null;
  return exchange(request, config, cookieHeader, deps, async (response) => {
    const error = statusError(response, 'homePage', request.url);
    if (error !== null) {
      await discardBody(response);
      throw error;
    }
    return readHomePage(await readPrefix(response, HOME_PREFIX_BYTES));
  });
}

/**
 * Legge la pagina Mod con la sessione di `login` (T-51): l'elenco di tutte le mod del server, attive e non,
 * con i blocchi di GIANTS per dipendenza. Si legge tutta, ma non oltre `GIANTS_MODS_MAX_BYTES`; il catalogo
 * di ModHub in fondo non si analizza (`parseModsPage`). Un solo conto per elenco e verifica (D-119).
 */
export async function modsPage(
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  deps: GiantsDeps = {},
): Promise<ModsPage> {
  const allowed = ALLOWED_REQUESTS.modsPage;
  const request: OutgoingRequest = {
    method: allowed.method,
    url: buildUrl(config.giantsBaseUrl, allowed),
    body: null,
  };
  const cookieHeader = sessionCookies.get(session) ?? null;
  return exchange(
    request,
    config,
    cookieHeader,
    { ...deps, timeoutMs: deps.timeoutMs ?? GIANTS_MODS_TIMEOUT_MS },
    async (response) => {
      const error = statusError(response, 'modsPage', request.url);
      if (error !== null) {
        await discardBody(response);
        throw error;
      }
      const bytes = await readLimited(response, 'modsPage', GIANTS_MODS_MAX_BYTES);
      return readModsPage(new TextDecoder('utf-8').decode(bytes));
    },
  );
}

/** Una pagina del catalogo ModHub: `category` e `page` sono numeri positivi; senza, «All» e la prima pagina. */
export interface ModHubQuery {
  readonly category?: number;
  readonly page?: number;
}

/**
 * La pagina Mod letta per il catalogo: le mod già sul server e la pagina del catalogo chiesta (T-52, D-120).
 * `catalog` è `null` se la pagina dice che la partita è accesa e non ha il catalogo (D-123).
 */
export interface ModHubPage {
  readonly mods: ModsPage;
  readonly catalog: ModHubCatalog | null;
  /** Perché manca il catalogo: partita accesa (D-123) o GIANTS non elenca mod (D-125); `null` se c'è. */
  readonly gap: 'GAME_ONLINE' | 'GIANTS_EMPTY' | null;
}

/**
 * Gli header di un `GET` di Chrome sulla pagina Mod, aperta dal link o dal menu della pagina stessa (D-126):
 * `Referer` è la pagina Mod senza parametri. Cookie, `Host` e `Connection` li aggiungono `exchange` e `formFetch`.
 */
function browserPageHeaders(url: URL): Headers {
  const headers = new Headers();
  headers.set('Upgrade-Insecure-Requests', '1');
  headers.set('User-Agent', GIANTS_USER_AGENT);
  headers.set('Accept', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8');
  headers.set('Referer', new URL('/mods.html?lang=en', url).href);
  headers.set('Accept-Language', 'en');
  return headers;
}

/**
 * Legge la pagina Mod con il catalogo ModHub di una categoria e di una pagina (T-52, D-120): da un'unica lettura
 * escono sia il catalogo (250 mod per pagina) sia l'elenco delle mod già sul server, per segnare «Già sul server».
 * Stesso tempo e stesso limite di `modsPage`. `category` e `page` fuori misura non partono (`FORBIDDEN_REQUEST`).
 */
export async function modHubPage(
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  query: ModHubQuery = {},
  deps: GiantsDeps = {},
): Promise<ModHubPage> {
  const allowed = ALLOWED_REQUESTS.modHubPage;
  const extra: Record<string, string> = {};
  if (query.category !== undefined) extra['category'] = String(query.category);
  if (query.page !== undefined) extra['page'] = String(query.page);
  const request: OutgoingRequest = {
    method: allowed.method,
    url: buildUrl(config.giantsBaseUrl, allowed, {}, extra),
    body: null,
  };
  const cookieHeader = sessionCookies.get(session) ?? null;
  // Come il browser (D-126): `formFetch` scrive i nomi degli header con le maiuscole, che GIANTS riconosce
  return exchange(
    request,
    config,
    cookieHeader,
    {
      ...deps,
      fetch: deps.fetch ?? formFetch,
      timeoutMs: deps.timeoutMs ?? GIANTS_MODS_TIMEOUT_MS,
    },
    async (response) => {
      const error = statusError(response, 'modHubPage', request.url);
      if (error !== null) {
        await discardBody(response);
        throw error;
      }
      const bytes = await readLimited(response, 'modHubPage', GIANTS_MODS_MAX_BYTES);
      return readModHubPage(new TextDecoder('utf-8').decode(bytes));
    },
    browserPageHeaders(request.url),
  );
}

/**
 * Invia una richiesta della lista chiusa e passa la risposta a `handle`, tutto entro il timeout.
 * `assertAllowedRequest` viene prima di `fetch`: una richiesta non ammessa non parte mai.
 */
async function exchange<T>(
  request: OutgoingRequest,
  config: Pick<Config, 'giantsBaseUrl'>,
  cookieHeader: string | null,
  deps: GiantsDeps,
  handle: (response: Response) => Promise<T>,
  extraHeaders?: Headers,
): Promise<T> {
  const name = assertAllowedRequest(request, config.giantsBaseUrl);
  const doFetch = deps.fetch ?? fetch;
  // AbortController + setTimeout, come in feed.ts: il timeout vale anche per il download
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? GIANTS_TIMEOUT_MS);
  try {
    const headers = new Headers(extraHeaders);
    if (cookieHeader !== null) headers.set('Cookie', cookieHeader);
    // `manual`: nessun reindirizzamento si segue, nemmeno sullo stesso host (D-76)
    const response = await doFetch(request.url, {
      method: request.method,
      headers,
      body: request.body,
      redirect: 'manual',
      signal: controller.signal,
    });
    return await handle(response);
  } catch (error) {
    throw toGiantsError(error, controller.signal, name);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Errore per uno stato HTTP non riuscito, o `null` se la risposta va bene. Al login un
 * reindirizzamento sullo stesso host si accetta solo per leggere il cookie: la destinazione non
 * si chiede mai, perché sarebbe una richiesta fuori dalla lista (D-76).
 */
function statusError(response: Response, name: AllowedName, url: URL): GiantsWebError | null {
  if (response.ok) return null;
  const { status } = response;
  if (status === 401 || status === 403) {
    return new GiantsWebError('LOGIN_FAILED', { request: name, status });
  }
  // In Node `manual` restituisce la risposta 3xx; `opaqueredirect` (stato 0) è la forma dei browser
  if (response.type === 'opaqueredirect' || (status >= 300 && status < 400)) {
    const elsewhere = pointsElsewhere(response.headers.get('Location'), url);
    if (name === 'login' && !elsewhere && response.type !== 'opaqueredirect') return null;
    return new GiantsWebError('REDIRECT', { request: name, status });
  }
  return new GiantsWebError('HTTP_STATUS', { request: name, status });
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

function readLogsPage(html: string): LogsPage {
  try {
    const page = parseLogPage(html);
    return { ...page, sizeBytes: new TextEncoder().encode(page.text).byteLength };
  } catch (error) {
    if (!(error instanceof LogPageParseError)) throw error;
    // La pagina di accesso al posto dei log: credenziali rifiutate o sessione scaduta (§6.4)
    const reason = error.reason === 'LOGIN_PAGE' ? 'LOGIN_FAILED' : 'UNEXPECTED_PAGE';
    throw new GiantsWebError(reason, { request: 'logsPage' });
  }
}

function readHomePage(html: string): HomePage {
  try {
    return parseHomePage(html);
  } catch (error) {
    if (!(error instanceof HomePageParseError)) throw error;
    switch (error.reason) {
      // La pagina di accesso al posto della pagina iniziale: sessione non valida
      case 'LOGIN_PAGE':
        throw new GiantsWebError('LOGIN_FAILED', { request: 'homePage' });
      case 'UNEXPECTED_FORM':
        throw new GiantsWebError('UNEXPECTED_FORM', { request: 'homePage', detail: error.detail });
      case 'NO_CONFIG_FORM':
        throw new GiantsWebError('UNEXPECTED_PAGE', { request: 'homePage' });
    }
  }
}

function readModsPage(html: string): ModsPage {
  try {
    return parseModsPage(html);
  } catch (error) {
    if (!(error instanceof ModsPageParseError)) throw error;
    // La pagina di accesso al posto della pagina Mod: sessione non valida
    if (error.reason === 'LOGIN_PAGE')
      throw new GiantsWebError('LOGIN_FAILED', { request: 'modsPage' });
    throw new GiantsWebError('UNEXPECTED_PAGE', { request: 'modsPage', detail: error.detail });
  }
}

function readModHubPage(html: string): ModHubPage {
  try {
    const mods = parseModsPage(html);
    try {
      return { mods, catalog: parseModHubCatalog(html), gap: null };
    } catch (error) {
      if (error instanceof ModHubCatalogParseError) {
        // GIANTS scrive che non ci sono mod: la pagina è valida e il catalogo è vuoto (D-125)
        if (error.reason === 'EMPTY_CATALOG') return { mods, catalog: null, gap: 'GIANTS_EMPTY' };
        // Partita accesa e nessuna sezione del catalogo: la pagina non lo mostra, non è un formato sbagliato (D-123)
        if (error.reason === 'NO_CATALOG' && mods.serverOnline) {
          return { mods, catalog: null, gap: 'GAME_ONLINE' };
        }
      }
      throw error;
    }
  } catch (error) {
    if (!(error instanceof ModsPageParseError || error instanceof ModHubCatalogParseError)) {
      throw error;
    }
    // La pagina di accesso al posto della pagina Mod: sessione non valida
    if (error.reason === 'LOGIN_PAGE')
      throw new GiantsWebError('LOGIN_FAILED', { request: 'modHubPage' });
    throw new GiantsWebError('UNEXPECTED_PAGE', { request: 'modHubPage', detail: error.detail });
  }
}

// --- Lettura limitata (copiata da feed.ts, D-76) ----------------------------------------------

/** Legge i primi `limit` byte e chiude la connessione: il resto della pagina non serve. */
async function readPrefix(response: Response, limit: number): Promise<string> {
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (bytes < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    chunks.push(value);
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder('utf-8').decode(joinChunks(chunks, bytes));
}

/** Legge il corpo un pezzo alla volta e si ferma appena supera il limite, senza scaricarlo tutto. */
async function readLimited(
  response: Response,
  name: AllowedName,
  limit: number = GIANTS_MAX_BYTES,
): Promise<Uint8Array> {
  if (Number(response.headers.get('Content-Length')) > limit) {
    await discardBody(response);
    throw new GiantsWebError('TOO_LARGE', { request: name });
  }
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return joinChunks(chunks, bytes);
    bytes += value.byteLength;
    if (bytes > limit) {
      await reader.cancel().catch(() => undefined);
      throw new GiantsWebError('TOO_LARGE', { request: name });
    }
    chunks.push(value);
  }
}

// Un solo blocco di byte: un carattere diviso tra due pezzi si decodifica intero
function joinChunks(chunks: readonly Uint8Array[], length: number): Uint8Array {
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

function toGiantsError(error: unknown, signal: AbortSignal, name: AllowedName): GiantsWebError {
  if (error instanceof GiantsWebError) return error;
  // Qualunque errore dopo lo scadere del timeout è un timeout, anche se arriva dal download
  if (signal.aborted) return new GiantsWebError('TIMEOUT', { request: name });
  return new GiantsWebError('NETWORK', { request: name, code: networkCode(error) });
}

// fetch di Node mette il codice in `cause.code`; si tiene solo se ha la forma di un codice
function networkCode(error: unknown): string | null {
  const cause = error instanceof Error ? error.cause : undefined;
  const code: unknown =
    typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined;
  return typeof code === 'string' && SAFE_CODE.test(code) ? code : null;
}
