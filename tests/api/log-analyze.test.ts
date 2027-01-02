// Integrazione di POST /api/log/analyze (T-22; 02-design.md §3.2, §6.2, §6.4; R-40; D-18, D-81).
// fetch è sempre finto: nessun contatto con il server di gioco né con l'interfaccia GIANTS (P-03).
// Gli indirizzi finti usano `.invalid`, un dominio che per standard non esiste mai (RFC 2606).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import * as handlerModule from '../../api/log/analyze';
import { POST as analyze } from '../../api/log/analyze';
import { analyzeLog } from '../../core/log/analyze';
import { parseSavegame } from '../../core/savegame/parse-savegame';
import type { ApiError, LogAnalysis } from '../../shared/api-types';
import { COOLDOWN_COOKIE_NAME } from '../../server/auth/cooldown';
import { SESSION_COOKIE_NAME, createSessionToken } from '../../server/auth/session';
import { FEED_TIMEOUT_MS } from '../../server/sources/feed';
import { GIANTS_MAX_BYTES, GIANTS_TIMEOUT_MS } from '../../server/sources/giants-web';

// Con `importOriginal` l'analisi resta quella vera; un solo test la fa fallire (errore imprevisto)
vi.mock('../../core/log/analyze', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../core/log/analyze')>();
  return { ...original, analyzeLog: vi.fn(original.analyzeLog) };
});

const USER = 'utente-finto';
const SECRET = 'segreto-finto-della-sessione-0123456789';
const GIANTS_PASSWORD = 'password-admin-finta';
const GIANTS_COOKIE = 'cookie-segreto-42';
const ENV: Record<string, string> = {
  GIANTS_BASE_URL: 'http://giants.invalid:8080',
  FEED_TOKEN: 'codice-finto-del-feed',
  GIANTS_WEB_USER: 'admin-finto',
  GIANTS_WEB_PASSWORD: GIANTS_PASSWORD,
  GAME_HOST: 'game.invalid',
  GAME_PORT: '12345',
  AUTH_USER: USER,
  AUTH_PASSWORD: 'password-finta-non-usata-qui',
  SESSION_SECRET: SECRET,
  SERVER_TIMEZONE: 'UTC',
};
// Nessuno di questi valori deve uscire nel corpo, negli header o nei log (P-04)
const SECRETS = [
  'codice-finto-del-feed',
  'giants.invalid',
  'game.invalid',
  'admin-finto',
  GIANTS_PASSWORD,
  encodeURIComponent(GIANTS_PASSWORD),
  GIANTS_COOKIE,
  SECRET,
  'password=',
  'username=',
];

const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
// Pagina ricostruita in T-03 attorno al log delle 23:54, non copiata dal server
const LOGS_PAGE = readFileSync(join(fixtures, 'logs-page.html'));
// Salvataggio del 28/10, con BOM e CRLF, come lo manderebbe il feed web (T-26)
const SAVEGAME_XML = readFileSync(join(fixtures, 'careerSavegame.xml'));
const SAVEGAME_PATH = '/feed/dedicated-server-savegame.html';
// Pagina di accesso finta: conta solo il campo password (V-11, D-80)
const LOGIN_PAGE =
  '<html><body><form method="post" action="index.html"><input type="text" name="username">' +
  '<input type="password" name="password"></form></body></html>';

const T0 = Date.UTC(2026, 10, 12, 20, 0, 0);

// --- Richieste e interfaccia GIANTS finta -------------------------------------------------------

interface AnalyzeRequestOptions {
  session?: boolean;
  /** Cookie in più, nella forma `nome=valore` (per esempio quello del cooldown). */
  cookies?: string[];
}

function analyzeRequest({ session = true, cookies = [] }: AnalyzeRequestOptions = {}): Request {
  const parts = [...cookies];
  if (session) parts.unshift(`${SESSION_COOKIE_NAME}=${createSessionToken(USER, SECRET)}`);
  const headers = new Headers();
  if (parts.length > 0) headers.set('cookie', parts.join('; '));
  return new Request('https://sito.example/api/log/analyze', { method: 'POST', headers });
}

/** Richiesta arrivata alla finta interfaccia GIANTS. */
interface Seen {
  method: string;
  url: URL;
  cookie: string | null;
  hasBody: boolean;
}

type Reply = () => Response | Promise<Response>;

interface Giants {
  /** Risposta al login (`/index.html`). */
  login?: Reply;
  /** Risposta alla pagina dei log (`/logs.html`). */
  logs?: Reply;
  /** Risposta del feed web al salvataggio (T-26). */
  savegame?: Reply;
}

const loginOk: Reply = () =>
  new Response(null, {
    status: 302,
    headers: [
      ['Location', '/index.html'],
      ['Set-Cookie', `SessionID=${GIANTS_COOKIE}; Path=/`],
    ],
  });
const logsOk: Reply = () => new Response(LOGS_PAGE);
const savegameOk: Reply = () => new Response(SAVEGAME_XML);

/** Come il vero fetch: se il segnale viene annullato prima della risposta, la richiesta fallisce. */
function abortable(reply: Promise<Response>, signal: AbortSignal | null | undefined) {
  return new Promise<Response>((resolve, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason));
    reply.then(resolve, reject);
  });
}

/** fetch finto: smista per percorso, come l'interfaccia vera, e ricorda cosa ha ricevuto. */
function giantsThat(replies: Giants = {}) {
  const requests: Seen[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input));
    requests.push({
      method: init?.method ?? 'GET',
      url,
      cookie: new Headers(init?.headers).get('cookie'),
      hasBody: init?.body !== undefined && init.body !== null,
    });
    // `async` + `await`: un errore lanciato da una risposta finta diventa un rifiuto, come in fetch
    if (url.pathname === '/index.html') {
      return abortable(Promise.resolve((replies.login ?? loginOk)()), init?.signal);
    }
    if (url.pathname === '/logs.html') {
      return abortable(Promise.resolve((replies.logs ?? logsOk)()), init?.signal);
    }
    if (url.pathname === SAVEGAME_PATH) {
      return abortable(Promise.resolve((replies.savegame ?? savegameOk)()), init?.signal);
    }
    return new Response('non trovato', { status: 404 });
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, requests };
}

/** fetch che non risponde mai: si sblocca solo quando il client annulla la richiesta. */
const hangs: Reply = () =>
  new Promise<Response>(() => {
    // Mai risolta: il client GIANTS la interrompe con il suo timeout
  });

// --- Lettura delle risposte ---------------------------------------------------------------------

async function readAnalysis(response: Response): Promise<LogAnalysis> {
  expect(response.status).toBe(200);
  // clone: il corpo resta leggibile per il controllo dei segreti
  return (await response.clone().json()) as LogAnalysis;
}

async function readError(response: Response): Promise<ApiError> {
  return (await response.clone().json()) as ApiError;
}

/** `nome=valore` del cookie del cooldown, come lo rimanderebbe il browser. */
function cooldownCookieOf(response: Response): string {
  const found = response.headers
    .getSetCookie()
    .find((line) => line.startsWith(`${COOLDOWN_COOKIE_NAME}=`));
  expect(found, 'Set-Cookie del cooldown').toBeDefined();
  return (found ?? '').split(';')[0] ?? '';
}

let errorLog: MockInstance<typeof console.error>;

/** Corpo, header e log degli errori non devono contenere nessun valore segreto. */
async function expectNoSecrets(response: Response): Promise<void> {
  const headers = [...response.headers].map(([name, value]) => `${name}: ${value}`).join('\n');
  const text = (await response.clone().text()) + headers + JSON.stringify(errorLog.mock.calls);
  for (const secret of SECRETS) expect(text).not.toContain(secret);
}

beforeEach(() => {
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  // Solo l'orologio è finto: i timer veri servono al timeout del client GIANTS
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// --- Test ---------------------------------------------------------------------------------------

describe('POST /api/log/analyze: accesso e configurazione', () => {
  it('esporta solo POST: Vercel risponde 405 agli altri metodi', () => {
    expect(Object.keys(handlerModule)).toEqual(['POST']);
  });

  it('senza sessione risponde 401 e non contatta GIANTS (P-05)', async () => {
    const { fetch } = giantsThat();
    const response = await analyze(analyzeRequest({ session: false }));
    expect(response.status).toBe(401);
    expect((await readError(response)).error).toBe('UNAUTHENTICATED');
    expect(fetch).not.toHaveBeenCalled();
    // Un rifiuto non apre nessun cooldown
    expect(response.headers.getSetCookie()).toEqual([]);
  });

  it('con una sessione alterata risponde 401', async () => {
    const { fetch } = giantsThat();
    const request = new Request('https://sito.example/api/log/analyze', {
      method: 'POST',
      headers: { cookie: `${SESSION_COOKIE_NAME}=finto.finto` },
    });
    expect((await analyze(request)).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('con un’env mancante risponde 500 INTERNAL, senza GIANTS e senza cooldown', async () => {
    vi.stubEnv('GIANTS_WEB_PASSWORD', '');
    const { fetch } = giantsThat();
    const response = await analyze(analyzeRequest());
    expect(response.status).toBe(500);
    expect((await readError(response)).error).toBe('INTERNAL');
    expect(fetch).not.toHaveBeenCalled();
    expect(response.headers.getSetCookie()).toEqual([]);
    await expectNoSecrets(response);
  });
});

describe('POST /api/log/analyze: analisi riuscita (R-40)', () => {
  it('restituisce la LogAnalysis del log più recente', async () => {
    giantsThat();
    const response = await analyze(analyzeRequest());
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = await readAnalysis(response);

    expect(body.analyzedAt).toBe(new Date(T0).toISOString());
    expect(body.file.name).toBe('log_2026-10-28_23-54-48.txt');
    expect(body.file.sizeBytes).toBeGreaterThan(700_000);
    expect(body.session.startedAt).toBe('2026-10-28T23:54:48.000Z');
    expect(body.totals).toEqual({ alto: 13, medio: 639, basso: 386, unclassified: 71 });
    expect(body.mods).toMatchObject({ presentCount: 995, addedCount: 990, dlcCount: 9 });
    expect(body.groups.every((group) => group.examples.length <= 3)).toBe(true);
    // Con il salvataggio del 28/10 letto dal feed: indizi dal log e dal salvataggio (T-26)
    expect(body.savegameRead).toBe(true);
    expect(body.conflicts.length).toBeGreaterThan(0);
    await expectNoSecrets(response);
  });

  it('è la stessa analisi che dà il core sullo stesso testo (la pagina non aggiunge né toglie nulla)', async () => {
    giantsThat();
    const body = await readAnalysis(await analyze(analyzeRequest()));
    const text = readFileSync(join(fixtures, 'log_2026-10-28_23-54-48.txt'), 'utf8');
    const direct = analyzeLog({
      text,
      fileName: 'log_2026-10-28_23-54-48.txt',
      sizeBytes: body.file.sizeBytes,
      timeZone: 'UTC',
      analyzedAt: new Date(T0),
      savegame: parseSavegame(SAVEGAME_XML.toString('utf8')),
    });
    expect(body.totals).toEqual(direct.totals);
    expect(body.conflicts).toEqual(direct.conflicts);
    expect(body.mods.reports).toEqual(direct.mods.reports);
    expect(body.groups.length).toBe(direct.groups.length);
    expect(body.mods.reports.length).toBe(direct.mods.reports.length);
  });

  it('fa solo tre richieste di lettura: login e pagina dei log (lista chiusa, P-12, §6.4) e il salvataggio dal feed', async () => {
    const { requests } = giantsThat();
    await analyze(analyzeRequest());

    const seen = requests.map((request) => [request.method, request.url.pathname]);
    expect(seen).toHaveLength(3);
    expect(seen).toEqual(
      expect.arrayContaining([
        ['GET', '/index.html'],
        ['GET', '/logs.html'],
        ['GET', SAVEGAME_PATH],
      ]),
    );
    // La pagina dei log viene dopo il login, che le dà la sessione
    const order = requests.map((request) => request.url.pathname);
    expect(order.indexOf('/index.html')).toBeLessThan(order.indexOf('/logs.html'));
    const login = requests.find((request) => request.url.pathname === '/index.html');
    const logs = requests.find((request) => request.url.pathname === '/logs.html');
    if (login === undefined || logs === undefined) throw new Error('richieste mancanti');
    expect(login.url.origin).toBe('http://giants.invalid:8080');
    expect(login.url.searchParams.get('login')).toBe('true');
    expect(login.url.searchParams.get('username')).toBe('admin-finto');
    expect(login.url.searchParams.get('password')).toBe(GIANTS_PASSWORD);
    expect(login.cookie).toBeNull();
    // La pagina dei log porta la sessione GIANTS e nessun'altra cosa del sito
    expect(logs.url.search).toBe('?lang=en');
    expect(logs.cookie).toBe(`SessionID=${GIANTS_COOKIE}`);
    expect(requests.some((request) => request.hasBody)).toBe(false);
    expect(requests.every((request) => request.method === 'GET')).toBe(true);
    expect(requests.map((request) => request.url.href).join('\n')).not.toContain('delete_log');
  });

  it('apre il cooldown: Set-Cookie firmato, HttpOnly, solo per questa API, senza segreti', async () => {
    giantsThat();
    const response = await analyze(analyzeRequest());
    const line = response.headers
      .getSetCookie()
      .find((cookie) => cookie.startsWith(`${COOLDOWN_COOKIE_NAME}=`));
    expect(line).toContain('Max-Age=60');
    expect(line).toContain('Path=/api/log/analyze');
    expect(line).toContain('HttpOnly');
    expect(line).toContain('Secure');
    // Il cookie di sessione GIANTS non arriva mai al browser (§6.4)
    expect(response.headers.getSetCookie()).toHaveLength(1);
    await expectNoSecrets(response);
  });

  it('con un altro SERVER_TIMEZONE le ore del log si convertono in UTC (D-71)', async () => {
    vi.stubEnv('SERVER_TIMEZONE', 'Europe/Rome');
    giantsThat();
    const body = await readAnalysis(await analyze(analyzeRequest()));
    expect(body.session.startedAt).toBe('2026-10-28T22:54:48.000Z');
  });
});

describe('POST /api/log/analyze: salvataggio dal feed (T-26, R-33)', () => {
  const savegameRequest = (requests: readonly Seen[]): Seen | undefined =>
    requests.find((request) => request.url.pathname === SAVEGAME_PATH);

  it('lo chiede al feed con il solo codice del feed, senza la sessione GIANTS e senza corpo', async () => {
    const { requests } = giantsThat();
    await analyze(analyzeRequest());

    const request = savegameRequest(requests);
    expect(request?.url.origin).toBe('http://giants.invalid:8080');
    expect(Object.fromEntries(request?.url.searchParams ?? [])).toEqual({
      code: 'codice-finto-del-feed',
      file: 'careerSavegame',
    });
    // L'account admin non serve al feed: la sua sessione non parte mai verso il salvataggio
    expect(request?.cookie).toBeNull();
    expect(request?.hasBody).toBe(false);
  });

  it('parte insieme al login, senza aspettare la pagina dei log (nessun secondo in più)', async () => {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { requests } = giantsThat({
      login: async () => {
        await gate;
        return loginOk();
      },
    });
    const pending = analyze(analyzeRequest());

    await vi.waitFor(() => expect(savegameRequest(requests)).toBeDefined());
    expect(requests.some((request) => request.url.pathname === '/logs.html')).toBe(false);
    release();
    expect((await pending).status).toBe(200);
  });

  it('valorizza inSavegame e dà gli indizi che lo richiedono: 12 non caricate nel salvataggio, il 28/10', async () => {
    giantsThat();
    const body = await readAnalysis(await analyze(analyzeRequest()));
    expect(body.savegameRead).toBe(true);
    expect(body.mods.reports.every((report) => report.inSavegame !== null)).toBe(true);
    const notLoaded = body.conflicts.filter((hint) => hint.kind === 'NON_CARICATA_NEL_SALVATAGGIO');
    expect(notLoaded).toHaveLength(12);
    expect(notLoaded.every((hint) => hint.confidence === 'bassa')).toBe(true);
  });

  it.each<[string, Reply]>([
    ['stato HTTP 404', () => new Response('non trovato', { status: 404 })],
    [
      'errore di rete',
      () => {
        throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
      },
    ],
    [
      'reindirizzamento',
      () => new Response(null, { status: 302, headers: { Location: 'http://altro.invalid/' } }),
    ],
    [
      'una pagina HTML al posto del salvataggio',
      () => new Response('<html><body>Accesso negato</body></html>'),
    ],
    ['un XML di un altro tipo', () => new Response('<Server name="x"/>')],
    [
      'un salvataggio con una mod senza required',
      () =>
        new Response(
          '<careerSavegame><mod modName="a" title="a" version="1" fileHash="x"/></careerSavegame>',
        ),
    ],
  ])(
    'se il salvataggio non si legge (%s) l’analisi esce lo stesso, con savegameRead falso',
    async (_case, savegame) => {
      giantsThat({ savegame });
      const response = await analyze(analyzeRequest());
      const body = await readAnalysis(response);

      expect(body.savegameRead).toBe(false);
      expect(body.mods.reports.length).toBeGreaterThan(0);
      expect(body.mods.reports.every((report) => report.inSavegame === null)).toBe(true);
      const kinds = body.conflicts.map((hint) => hint.kind);
      expect(kinds).not.toContain('NON_CARICATA_NEL_SALVATAGGIO');
      expect(kinds).not.toContain('RICHIESTA_ASSENTE');
      // Il log resta quello di sempre
      expect(body.totals).toEqual({ alto: 13, medio: 639, basso: 386, unclassified: 71 });
      // Il guasto si vede nei log di Vercel, senza segreti
      expect(errorLog.mock.calls.map((call) => String(call[0])).join('\n')).toContain(
        'Salvataggio:',
      );
      await expectNoSecrets(response);
    },
  );

  it('se il feed non risponde entro 5 s l’analisi esce senza salvataggio', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(T0);
    giantsThat({ savegame: hangs });
    const pending = analyze(analyzeRequest());
    await vi.advanceTimersByTimeAsync(FEED_TIMEOUT_MS);
    const body = await readAnalysis(await pending);
    expect(body.savegameRead).toBe(false);
  });

  it('un guasto del log resta l’errore del log, anche se il salvataggio si legge', async () => {
    giantsThat({ logs: () => new Response(LOGIN_PAGE) });
    const response = await analyze(analyzeRequest());
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('GIANTS_LOGIN_FAILED');
  });

  it('il feed non è raggiungibile ma il log sì: nessun errore dell’API, nessun segreto nei log', async () => {
    giantsThat({
      savegame: () => {
        throw new TypeError('fetch failed', {
          cause: new Error(
            'connect ECONNREFUSED http://giants.invalid:8080/?code=codice-finto-del-feed',
          ),
        });
      },
    });
    const response = await analyze(analyzeRequest());
    expect(response.status).toBe(200);
    await expectNoSecrets(response);
  });
});

describe('POST /api/log/analyze: cooldown (R-40, D-07, D-18)', () => {
  async function firstAnalysis(): Promise<{ cookie: string; response: Response }> {
    const response = await analyze(analyzeRequest());
    expect(response.status).toBe(200);
    return { cookie: cooldownCookieOf(response), response };
  }

  it('un secondo clic subito dopo dà 429 COOLDOWN con retryAfterSec e senza contattare GIANTS', async () => {
    const { fetch } = giantsThat();
    const { cookie } = await firstAnalysis();
    fetch.mockClear();

    const response = await analyze(analyzeRequest({ cookies: [cookie] }));
    expect(response.status).toBe(429);
    const body = await readError(response);
    expect(body.error).toBe('COOLDOWN');
    expect(body.retryAfterSec).toBe(60);
    expect(response.headers.get('retry-after')).toBe('60');
    expect(body.message).toBe('Analisi appena eseguita: attendi prima di rilanciarla.');
    expect(fetch).not.toHaveBeenCalled();
    await expectNoSecrets(response);
  });

  it('i secondi mancanti scendono con il tempo, e il rifiuto non rinnova il cooldown', async () => {
    giantsThat();
    const { cookie } = await firstAnalysis();

    vi.setSystemTime(T0 + 25_000);
    const refused = await analyze(analyzeRequest({ cookies: [cookie] }));
    expect((await readError(refused)).retryAfterSec).toBe(35);
    // Se il rifiuto rinnovasse l'attesa, chi insiste non potrebbe più analizzare
    expect(refused.headers.getSetCookie()).toEqual([]);
  });

  it('con i secondi non interi arrotonda per eccesso (mai «0 s»)', async () => {
    giantsThat();
    const { cookie } = await firstAnalysis();

    vi.setSystemTime(T0 + 59_500);
    const refused = await analyze(analyzeRequest({ cookies: [cookie] }));
    expect((await readError(refused)).retryAfterSec).toBe(1);
  });

  it('dopo 60 s l’analisi riparte e rifà il login (D-81)', async () => {
    const { fetch, requests } = giantsThat();
    const { cookie } = await firstAnalysis();

    vi.setSystemTime(T0 + 60_000);
    const response = await analyze(analyzeRequest({ cookies: [cookie] }));
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(6); // tre richieste per analisi
    expect(requests.filter((request) => request.url.pathname === '/index.html')).toHaveLength(2);
    // Il nuovo cooldown parte da ora
    vi.setSystemTime(T0 + 60_000 + 10_000);
    const again = await analyze(analyzeRequest({ cookies: [cooldownCookieOf(response)] }));
    expect((await readError(again)).retryAfterSec).toBe(50);
  });

  it('senza il cookie del cooldown (cancellato) l’analisi riparte: il limite è per browser (D-18)', async () => {
    giantsThat();
    await firstAnalysis();
    expect((await analyze(analyzeRequest())).status).toBe(200);
  });

  it('un cookie del cooldown non vale senza sessione: prima il 401', async () => {
    giantsThat();
    const { cookie } = await firstAnalysis();
    const response = await analyze(analyzeRequest({ session: false, cookies: [cookie] }));
    expect(response.status).toBe(401);
  });
});

describe('POST /api/log/analyze: errori di GIANTS (§3.2, D-81)', () => {
  const NETWORK = (): Response => {
    throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
  };

  it.each<[string, Giants, number, ApiError['error']]>([
    [
      'login rifiutato (pagina di accesso al posto dei log)',
      { logs: () => new Response(LOGIN_PAGE) },
      502,
      'GIANTS_LOGIN_FAILED',
    ],
    [
      'login con stato 401',
      { login: () => new Response('no', { status: 401 }) },
      502,
      'GIANTS_LOGIN_FAILED',
    ],
    [
      'pagina dei log con stato 403',
      { logs: () => new Response('no', { status: 403 }) },
      502,
      'GIANTS_LOGIN_FAILED',
    ],
    ['interfaccia non raggiungibile (rete)', { login: NETWORK }, 502, 'LOG_UNAVAILABLE'],
    ['pagina dei log non raggiungibile (rete)', { logs: NETWORK }, 502, 'LOG_UNAVAILABLE'],
    [
      'login con stato 503',
      { login: () => new Response(null, { status: 503 }) },
      502,
      'LOG_UNAVAILABLE',
    ],
    [
      'pagina dei log con stato 500',
      { logs: () => new Response(null, { status: 500 }) },
      502,
      'LOG_UNAVAILABLE',
    ],
    [
      'pagina dei log con un reindirizzamento verso un altro indirizzo',
      {
        logs: () =>
          new Response(null, { status: 302, headers: { Location: 'http://altrove.invalid/' } }),
      },
      502,
      'LOG_UNAVAILABLE',
    ],
    [
      'pagina che non è quella dei log',
      { logs: () => new Response('<html>boh</html>') },
      502,
      'LOG_UNAVAILABLE',
    ],
    [
      'pagina oltre 8 MB',
      {
        logs: () =>
          new Response('x', { headers: { 'Content-Length': String(GIANTS_MAX_BYTES + 1) } }),
      },
      502,
      'LOG_UNAVAILABLE',
    ],
  ])('%s → %i %s', async (_title, replies, status, code) => {
    giantsThat(replies);
    const response = await analyze(analyzeRequest());
    expect(response.status).toBe(status);
    const body = await readError(response);
    expect(body.error).toBe(code);
    // Il dettaglio sta solo nei log di Vercel, una riga per errore
    expect(errorLog).toHaveBeenCalledOnce();
    await expectNoSecrets(response);
  });

  it('un errore non cambia i messaggi: sono quelli fissi in italiano di §3.2', async () => {
    giantsThat({ logs: () => new Response(LOGIN_PAGE) });
    expect((await readError(await analyze(analyzeRequest()))).message).toBe(
      'Accesso al pannello del server rifiutato.',
    );
    giantsThat({ login: NETWORK });
    expect((await readError(await analyze(analyzeRequest()))).message).toBe(
      'Il log del server non è raggiungibile.',
    );
  });

  it('se GIANTS non risponde entro il timeout → 504 TIMEOUT', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(T0);
    giantsThat({ login: hangs });
    const pending = analyze(analyzeRequest());
    await vi.advanceTimersByTimeAsync(GIANTS_TIMEOUT_MS);
    const response = await pending;
    expect(response.status).toBe(504);
    expect((await readError(response)).error).toBe('TIMEOUT');
    await expectNoSecrets(response);
  });

  it('anche un’analisi fallita apre il cooldown: ogni accesso a GIANTS conta', async () => {
    const { fetch } = giantsThat({ logs: () => new Response(LOGIN_PAGE) });
    const failed = await analyze(analyzeRequest());
    expect(failed.status).toBe(502);
    const cookie = cooldownCookieOf(failed);
    fetch.mockClear();

    const retry = await analyze(analyzeRequest({ cookies: [cookie] }));
    expect(retry.status).toBe(429);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('dopo un errore e l’attesa, GIANTS di nuovo raggiungibile → analisi riuscita', async () => {
    const replies: Giants = { login: NETWORK };
    giantsThat(replies);
    const failed = await analyze(analyzeRequest());
    expect(failed.status).toBe(502);

    delete replies.login;
    vi.setSystemTime(T0 + 60_000);
    const ok = await analyze(analyzeRequest({ cookies: [cooldownCookieOf(failed)] }));
    expect(ok.status).toBe(200);
  });
});

describe('POST /api/log/analyze: errore imprevisto dopo l’accesso a GIANTS', () => {
  it('dà 500 INTERNAL generico, senza dettagli, e apre comunque il cooldown', async () => {
    giantsThat();
    vi.mocked(analyzeLog).mockImplementationOnce(() => {
      throw new Error(`guasto interno con ${GIANTS_PASSWORD} e http://giants.invalid:8080/x`);
    });
    const response = await analyze(analyzeRequest());
    expect(response.status).toBe(500);
    const body = await readError(response);
    expect(body).toEqual({ error: 'INTERNAL', message: 'Errore interno: riprova più tardi.' });
    // Il dettaglio sta solo nei log, con la password e l'indirizzo nascosti (P-04)
    expect(errorLog).toHaveBeenCalledOnce();
    await expectNoSecrets(response);
    expect(cooldownCookieOf(response)).toMatch(new RegExp(`^${COOLDOWN_COOKIE_NAME}=`));
  });
});
