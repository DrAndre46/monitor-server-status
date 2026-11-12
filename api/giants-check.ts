// GET /api/giants-check — PROVA TEMPORANEA di T-16 (D-76): si toglie prima che T-16 entri in `dev`.
// Serve solo alla prova reale da una Preview, con permesso di Andrea (🔒; V-2, V-6, V-11).
// Fa login e pagina dei log con il client in lista chiusa (§6.4) e restituisce esiti, tempi, nomi
// e attributi dei cookie GIANTS e nome, dimensione e logActive del log. Mai HTML, testo del log
// (contiene i nomi dei giocatori), indirizzo, credenziali o valori dei cookie (P-04, P-06).
// Diagnostica (D-79): di ogni risposta GIANTS anche stato, percorso dell'eventuale rimando, numero
// di cookie, byte e tipo di pagina, letti da una copia della risposta; il client non cambia.
import { LogPageParseError, parseLogPage } from '../core/log/parse-log-page';
import { requireSession } from '../server/auth/require-session';
import { loadConfig, type Config } from '../server/config';
import { internalErrorResponse, jsonResponse } from '../server/http';
import {
  GIANTS_MAX_BYTES,
  GIANTS_TIMEOUT_MS,
  GiantsWebError,
  login,
  logsPage,
  type CookieInfo,
  type GiantsDeps,
  type GiantsSession,
} from '../server/sources/giants-web';

interface StepFailure {
  ok: false;
  ms: number;
  reason: string;
  status: number | null;
  message: string;
}

interface PageStep {
  ok: true;
  ms: number;
  logFile: string;
  sizeBytes: number;
  logActive: boolean;
  lines: number;
}

type PageReport = PageStep | StepFailure;

/**
 * Cosa si è visto di una risposta GIANTS, senza segreti (D-79). Dell'eventuale rimando si tiene
 * solo il percorso: i parametri potrebbero contenere le credenziali.
 */
interface ResponseTrace {
  request: 'login' | 'logsPage' | 'altro';
  status: number;
  redirect: { sameHost: boolean; path: string | null } | null;
  setCookies: number;
  /** Byte del corpo letti fino al limite di §6.4; `null` se la lettura si è interrotta. */
  bytes: number | null;
  /** Tipo di pagina secondo `parseLogPage`, la stessa regola del client. */
  page: 'log' | 'accesso' | 'altro' | null;
}

interface CheckReport {
  checkedAt: string;
  /** Prova con la sessione della chiamata precedente, se l'istanza è la stessa: dice quanto dura. */
  reuse: (PageReport & { ageSec: number }) | null;
  login: { ok: true; ms: number; cookies: readonly CookieInfo[] } | StepFailure | null;
  logsPage: PageReport | null;
  /** Le risposte GIANTS di questa chiamata, in ordine (D-79). */
  trace: ResponseTrace[];
}

// Vive quanto l'istanza della funzione: Vercel può riusarla tra due richieste oppure no (§7)
let cached: { session: GiantsSession; obtainedAt: number } | null = null;

export async function GET(request: Request): Promise<Response> {
  let config: Config | undefined;
  try {
    config = loadConfig();
    const check = requireSession(request, config);
    if (!check.ok) return check.response;
    return jsonResponse(await runCheck(config));
  } catch (error) {
    return internalErrorResponse(error, config);
  }
}

async function runCheck(config: Config): Promise<CheckReport> {
  const traces: Promise<ResponseTrace>[] = [];
  const deps: GiantsDeps = { fetch: tracingFetch(traces) };
  const report: CheckReport = {
    checkedAt: new Date().toISOString(),
    reuse: null,
    login: null,
    logsPage: null,
    trace: [],
  };
  await runSteps(config, deps, report);
  report.trace = await Promise.all(traces);
  return report;
}

async function runSteps(config: Config, deps: GiantsDeps, report: CheckReport): Promise<void> {
  if (cached !== null) {
    const ageSec = Math.round((Date.now() - cached.obtainedAt) / 1000);
    report.reuse = { ...(await readPage(config, cached.session, deps)), ageSec };
    // Se la sessione vale ancora non si rifà il login: meno accessi al pannello di Davide (V-11)
    if (report.reuse.ok) return;
    cached = null;
  }
  const start = performance.now();
  try {
    const session = await login(config, deps);
    report.login = { ok: true, ms: elapsed(start), cookies: session.cookies };
    cached = { session, obtainedAt: Date.now() };
    report.logsPage = await readPage(config, session, deps);
  } catch (error) {
    report.login = failure(error, start);
  }
}

async function readPage(
  config: Config,
  session: GiantsSession,
  deps: GiantsDeps,
): Promise<PageReport> {
  const start = performance.now();
  try {
    const page = await logsPage(config, session, deps);
    return {
      ok: true,
      ms: elapsed(start),
      logFile: page.logFile,
      sizeBytes: page.sizeBytes,
      logActive: page.logActive,
      lines: page.lines.length,
    };
  } catch (error) {
    return failure(error, start);
  }
}

// Solo gli errori del client, che non contengono segreti; gli altri diventano un 500 generico
function failure(error: unknown, start: number): StepFailure {
  if (!(error instanceof GiantsWebError)) throw error;
  return {
    ok: false,
    ms: elapsed(start),
    reason: error.reason,
    status: error.status,
    message: error.message,
  };
}

const elapsed = (start: number): number => Math.round(performance.now() - start);

// --- Diagnostica (D-79) -----------------------------------------------------------------------

/**
 * fetch che passa la richiesta al fetch vero e descrive una copia della risposta. Il client
 * riceve la risposta originale e la tratta come sempre: la lista chiusa resta la sua (§6.4).
 */
function tracingFetch(traces: Promise<ResponseTrace>[]): typeof fetch {
  return async (input, init) => {
    const response = await fetch(input, init);
    const url = new URL(input instanceof Request ? input.url : String(input));
    traces.push(describe(url, response.clone()));
    return response;
  };
}

async function describe(url: URL, response: Response): Promise<ResponseTrace> {
  const html = await readCopy(response);
  return {
    request: requestName(url.pathname),
    status: response.status,
    redirect: redirectOf(response.headers.get('Location'), url),
    setCookies: response.headers.getSetCookie().length,
    bytes: html === null ? null : new TextEncoder().encode(html).byteLength,
    page: html === null ? null : pageKind(html),
  };
}

function requestName(pathname: string): ResponseTrace['request'] {
  if (pathname === '/index.html') return 'login';
  return pathname === '/logs.html' ? 'logsPage' : 'altro';
}

function redirectOf(location: string | null, url: URL): ResponseTrace['redirect'] {
  if (location === null) return null;
  try {
    const target = new URL(location, url);
    return { sameHost: target.origin === url.origin, path: target.pathname };
  } catch {
    return { sameHost: false, path: null };
  }
}

// Con il limite e il timeout di §6.4: il client annulla il corpo del login, la copia no, quindi un
// server che non chiude la risposta non deve bloccare la prova. Limite, timeout o errore: `null`
async function readCopy(response: Response): Promise<string | null> {
  if (response.body === null) return '';
  const reader = response.body.getReader();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => undefined);
  }, GIANTS_TIMEOUT_MS);
  const decoder = new TextDecoder('utf-8');
  let html = '';
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (timedOut) return null;
      if (done) return html + decoder.decode();
      bytes += value.byteLength;
      if (bytes > GIANTS_MAX_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      html += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function pageKind(html: string): ResponseTrace['page'] {
  try {
    parseLogPage(html);
    return 'log';
  } catch (error) {
    if (error instanceof LogPageParseError && error.reason === 'LOGIN_PAGE') return 'accesso';
    return 'altro';
  }
}
