// GET /api/giants-check — PROVA TEMPORANEA di T-16 (D-76): si toglie prima che T-16 entri in `dev`.
// Serve solo alla prova reale da una Preview, con permesso di Andrea (🔒; V-2, V-6, V-11).
// Fa login e pagina dei log con il client in lista chiusa (§6.4) e restituisce esiti, tempi, nomi
// e attributi dei cookie GIANTS e nome, dimensione e logActive del log. Mai HTML, testo del log
// (contiene i nomi dei giocatori), indirizzo, credenziali o valori dei cookie (P-04, P-06).
import { requireSession } from '../server/auth/require-session';
import { loadConfig, type Config } from '../server/config';
import { internalErrorResponse, jsonResponse } from '../server/http';
import {
  GiantsWebError,
  login,
  logsPage,
  type CookieInfo,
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

interface CheckReport {
  checkedAt: string;
  /** Prova con la sessione della chiamata precedente, se l'istanza è la stessa: dice quanto dura. */
  reuse: (PageReport & { ageSec: number }) | null;
  login: { ok: true; ms: number; cookies: readonly CookieInfo[] } | StepFailure | null;
  logsPage: PageReport | null;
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
  const report: CheckReport = {
    checkedAt: new Date().toISOString(),
    reuse: null,
    login: null,
    logsPage: null,
  };
  if (cached !== null) {
    const ageSec = Math.round((Date.now() - cached.obtainedAt) / 1000);
    report.reuse = { ...(await readPage(config, cached.session)), ageSec };
    // Se la sessione vale ancora non si rifà il login: meno accessi al pannello di Davide (V-11)
    if (report.reuse.ok) return report;
    cached = null;
  }
  const start = performance.now();
  try {
    const session = await login(config);
    report.login = { ok: true, ms: elapsed(start), cookies: session.cookies };
    cached = { session, obtainedAt: Date.now() };
    report.logsPage = await readPage(config, session);
  } catch (error) {
    report.login = failure(error, start);
  }
  return report;
}

async function readPage(config: Config, session: GiantsSession): Promise<PageReport> {
  const start = performance.now();
  try {
    const page = await logsPage(config, session);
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
