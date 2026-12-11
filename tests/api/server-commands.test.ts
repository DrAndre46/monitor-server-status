// Integrazione di POST /api/server/stop, /restart e /start e di GET /api/server/start-settings
// (T-49, T-50; 02-design.md §3.2, §6.5; R-44; D-108, D-112, D-115).
// fetch è sempre finto: nessun contatto con il server di gioco né con l'interfaccia GIANTS (P-03).
// Gli indirizzi finti usano `.invalid`, un dominio che per standard non esiste mai (RFC 2606).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { POST as restart } from '../../api/server/restart';
import { POST as start } from '../../api/server/start';
import { GET as startSettings } from '../../api/server/start-settings';
import { POST as stop } from '../../api/server/stop';
import type { ApiError, StartSettings } from '../../shared/api-types';
import { COMMAND_COOLDOWN, cooldownCookie } from '../../server/auth/cooldown';
import { SESSION_COOKIE_NAME, createSessionToken } from '../../server/auth/session';
import { FEED_TIMEOUT_MS } from '../../server/sources/feed';
import { GIANTS_TIMEOUT_MS } from '../../server/sources/giants-web';

// I comandi partono con `formFetch` (node:http, D-118): qui si manda al fetch finto, come le altre richieste
vi.mock('../../server/sources/form-fetch', () => ({
  formFetch: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
}));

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
  VERCEL_ENV: 'production',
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
// Feed con 6 giocatori: IN_GIOCO
const FEED_PLAYING = readFileSync(join(fixtures, 'feed-acceso.xml'));
const FEED_WAITING =
  '<Server name="Partita" mapName="Mappa" version="1.0.0.0">' +
  '<Slots capacity="8" numUsed="0"><Player isUsed="false"/></Slots><Mods/></Server>';
// Il feed vero a partita ferma (11/12, V-1): nessun attributo, otto slot vuoti e nessuna mod
const FEED_NO_GAME = readFileSync(join(fixtures, 'feed-fermo.xml'), 'utf8');
const FEED_STARTING_PATH = '/feed/dedicated-server-stats.xml';

// Pagina iniziale a partita ferma (form di avvio, slot 1) e in corso (Stop e Restart), T-50
const HOME_STOPPED = readFileSync(join(fixtures, 'game-page-stopped.html'), 'utf8');
const HOME_RUNNING = readFileSync(join(fixtures, 'game-page-running.html'), 'utf8');
// Nome e password della partita stanno nel form e si rimandano com'erano (V-14, D-116): valori finti del fixture
const START_BODY =
  'game_name=Partita+di+prova&admin_password=finta-admin-1&game_password=finta-gioco-2&savegame=1&mp_language=it&auto_save_interval=20&stats_interval=60&pause_game_if_empty=2&start_server=Start';

const LOGIN_PAGE =
  '<html><body><form method="post" action="index.html"><input type="text" name="username">' +
  '<input type="password" name="password"></form></body></html>';

const T0 = Date.UTC(2026, 11, 7, 12, 0, 0);

// --- Richieste e interfaccia GIANTS finta -------------------------------------------------------

interface CommandRequestOptions {
  command?: 'stop' | 'restart' | 'start';
  session?: boolean;
  origin?: string | null;
  cookies?: string[];
}

function commandRequest({
  command = 'stop',
  session = true,
  origin = 'https://sito.example',
  cookies = [],
}: CommandRequestOptions = {}): Request {
  const parts = [...cookies];
  if (session) parts.unshift(`${SESSION_COOKIE_NAME}=${createSessionToken(USER, SECRET)}`);
  const headers = new Headers();
  if (parts.length > 0) headers.set('cookie', parts.join('; '));
  if (origin !== null) headers.set('origin', origin);
  return new Request(`https://sito.example/api/server/${command}`, { method: 'POST', headers });
}

interface Seen {
  method: string;
  url: URL;
  cookie: string | null;
  body: string | null;
}

type Reply = () => Response | Promise<Response>;

interface Giants {
  /** Risposta del feed (`/feed/dedicated-server-stats.xml`). */
  feed?: Reply;
  /** Risposta al login (GET `/index.html?login=true…`). */
  login?: Reply;
  /** Risposta alla pagina iniziale (GET `/index.html?lang=en`, T-50). */
  home?: Reply;
  /** Le pagine iniziali una dopo l'altra, l'ultima ripetuta: prima e dopo il comando (D-117). Con `home` vale `home`. */
  homes?: readonly string[];
  /** Risposta al comando (POST `/index.html`). */
  command?: Reply;
}

const feedReturns =
  (xml: BodyInit): Reply =>
  () =>
    new Response(xml);
const loginOk: Reply = () =>
  new Response(null, {
    status: 302,
    headers: [
      ['Location', '/index.html'],
      ['Set-Cookie', `SessionID=${GIANTS_COOKIE}; Path=/`],
    ],
  });
const commandOk: Reply = () => new Response('<html><body>ok</body></html>');
const homeReturns =
  (html: string): Reply =>
  () =>
    new Response(html);
/** Una pagina per ogni lettura, nell'ordine; finite le pagine resta l'ultima. */
function homeSequence(pages: readonly string[]): Reply {
  let reads = 0;
  return () => new Response(pages[Math.min(reads++, pages.length - 1)]);
}
const hangs: Reply = () =>
  new Promise<Response>(() => {
    // Mai risolta: il client GIANTS la interrompe con il suo timeout
  });

/** Come il vero fetch: se il segnale viene annullato prima della risposta, la richiesta fallisce. */
function abortable(reply: Promise<Response>, signal: AbortSignal | null | undefined) {
  return new Promise<Response>((resolve, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason));
    reply.then(resolve, reject);
  });
}

/** fetch finto: smista per metodo e percorso, come l'interfaccia vera, e ricorda cosa ha ricevuto. */
function giantsThat(replies: Giants = {}) {
  const requests: Seen[] = [];
  const homeReply = replies.home ?? homeSequence(replies.homes ?? [HOME_STOPPED]);
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    requests.push({
      method,
      url,
      cookie: new Headers(init?.headers).get('cookie'),
      body: init?.body instanceof URLSearchParams ? init.body.toString() : null,
    });
    const reply = (() => {
      if (url.pathname === FEED_STARTING_PATH) return replies.feed ?? feedReturns(FEED_PLAYING);
      if (url.pathname === '/index.html' && method === 'POST') return replies.command ?? commandOk;
      // Il login e la pagina iniziale sono due GET sullo stesso percorso: li distingue `login=true`
      if (url.pathname === '/index.html' && url.searchParams.has('login')) {
        return replies.login ?? loginOk;
      }
      if (url.pathname === '/index.html') return homeReply;
      return () => new Response('non trovato', { status: 404 });
    })();
    return abortable(Promise.resolve(reply()), init?.signal);
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, requests, posts: () => requests.filter((request) => request.method === 'POST') };
}

async function readError(response: Response): Promise<ApiError> {
  return (await response.clone().json()) as ApiError;
}

/** `nome=valore` del cookie del cooldown dei comandi, come lo rimanderebbe il browser. */
function commandCooldownOf(response: Response): string | undefined {
  return response.headers
    .getSetCookie()
    .find((line) => line.startsWith(`${COMMAND_COOLDOWN.cookieName}=`));
}

let errorLog: MockInstance<typeof console.error>;
let infoLog: MockInstance<typeof console.info>;

// Nome e password della partita, come li scrive il form della pagina GIANTS (valori finti del fixture):
// Avvia li rimanda a GIANTS, ma al browser e ai log non devono arrivare mai (D-116)
const PAGE_VALUES = ['Partita di prova', 'finta-admin-1', 'finta-gioco-2'];

/** Corpo, header e log degli errori non devono contenere nessun valore segreto. */
async function expectNoSecrets(response: Response): Promise<void> {
  const headers = [...response.headers].map(([name, value]) => `${name}: ${value}`).join('\n');
  const logs = JSON.stringify([...errorLog.mock.calls, ...infoLog.mock.calls]);
  const text = (await response.clone().text()) + headers + logs;
  for (const secret of [...SECRETS, ...PAGE_VALUES]) expect(text).not.toContain(secret);
}

beforeEach(() => {
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  infoLog = vi.spyOn(console, 'info').mockImplementation(() => undefined);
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

describe.each([
  ['stop', stop, 'stop_server=Stop', FEED_PLAYING],
  ['restart', restart, 'restart_server=Restart', FEED_WAITING],
] as const)('POST /api/server/%s', (name, handler, expectedBody, feed) => {
  // Prima del comando la pagina GIANTS mostra Stop e Restart; dopo Ferma mostra Start (D-117)
  const homes = name === 'stop' ? [HOME_RUNNING, HOME_STOPPED] : [HOME_RUNNING];
  const giants = (replies: Giants = {}) => giantsThat({ homes, ...replies });

  it('con tutto in regola: legge il feed, entra, legge la pagina, manda il comando, risponde 204 e apre l’attesa', async () => {
    const { requests } = giants({ feed: feedReturns(feed) });
    const response = await handler(commandRequest({ command: name }));

    expect(response.status).toBe(204);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    // Stato dal feed, login, pagina iniziale, comando; solo Ferma rilegge la pagina per verificare (D-117)
    expect(requests.map((request) => `${request.method} ${request.url.pathname}`)).toEqual([
      `GET ${FEED_STARTING_PATH}`,
      'GET /index.html',
      'GET /index.html',
      'POST /index.html',
      ...(name === 'stop' ? ['GET /index.html'] : []),
    ]);
    expect(requests[1]?.url.searchParams.has('login')).toBe(true);
    expect(requests[2]?.url.search).toBe('?lang=en');
    const command = requests[3];
    expect(command?.url.search).toBe('?lang=en');
    expect(command?.body).toBe(expectedBody);
    expect(command?.cookie).toBe(`SessionID=${GIANTS_COOKIE}`);
    // L'attesa di 60 s vale solo per i comandi
    const cooldown = commandCooldownOf(response);
    expect(cooldown).toContain('Max-Age=60');
    expect(cooldown).toContain('Path=/api/server');
    await expectNoSecrets(response);
  });

  it('senza sessione risponde 401 e non contatta nessuno', async () => {
    const { fetch } = giants();
    const response = await handler(commandRequest({ command: name, session: false }));
    expect(response.status).toBe(401);
    expect((await readError(response)).error).toBe('UNAUTHENTICATED');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['sbagliato', 'https://altro.example'],
    ['mancante', null],
  ])('con un Origin %s risponde 403 e non contatta nessuno', async (_case, origin) => {
    const { fetch } = giants();
    const response = await handler(commandRequest({ command: name, origin }));
    expect(response.status).toBe(403);
    expect((await readError(response)).error).toBe('FORBIDDEN_ORIGIN');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['preview', 'development', ''])(
    'con VERCEL_ENV=«%s» risponde 403 COMMANDS_DISABLED e non contatta nessuno',
    async (env) => {
      vi.stubEnv('VERCEL_ENV', env);
      const { fetch } = giants();
      const response = await handler(commandRequest({ command: name }));
      expect(response.status).toBe(403);
      expect((await readError(response)).error).toBe('COMMANDS_DISABLED');
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('senza VERCEL_ENV (in locale) rifiuta il comando', async () => {
    vi.unstubAllEnvs();
    for (const [key, value] of Object.entries(ENV)) {
      if (key !== 'VERCEL_ENV') vi.stubEnv(key, value);
    }
    vi.stubEnv('VERCEL_ENV', undefined as unknown as string);
    const { fetch } = giants();
    const response = await handler(commandRequest({ command: name }));
    expect(response.status).toBe(403);
    expect((await readError(response)).error).toBe('COMMANDS_DISABLED');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('entro 60 s dall’ultimo comando risponde 429 e non contatta nessuno', async () => {
    const { fetch } = giants();
    const cookie = cooldownCookie(SECRET, T0 - 10_000, COMMAND_COOLDOWN).split(';')[0] ?? '';
    const response = await handler(commandRequest({ command: name, cookies: [cookie] }));
    expect(response.status).toBe(429);
    const body = await readError(response);
    expect(body.error).toBe('COOLDOWN');
    expect(body.retryAfterSec).toBe(50);
    expect(response.headers.get('Retry-After')).toBe('50');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('con la partita ferma risponde 409 e non entra in GIANTS né apre l’attesa', async () => {
    const { requests } = giants({ feed: feedReturns(FEED_NO_GAME) });
    const response = await handler(commandRequest({ command: name }));
    expect(response.status).toBe(409);
    const body = await readError(response);
    expect(body.error).toBe('STATE_CONFLICT');
    expect(body.message).toBe('La partita è già ferma.');
    // Solo il feed: nessun login e nessun comando
    expect(requests.map((request) => request.url.pathname)).toEqual([FEED_STARTING_PATH]);
    expect(commandCooldownOf(response)).toBeUndefined();
    await expectNoSecrets(response);
  });

  it('con la pagina GIANTS che mostra già la partita ferma risponde 409 e non manda il comando', async () => {
    const { posts } = giants({ feed: feedReturns(feed), home: homeReturns(HOME_STOPPED) });
    const response = await handler(commandRequest({ command: name }));
    expect(response.status).toBe(409);
    const body = await readError(response);
    expect(body.error).toBe('STATE_CONFLICT');
    expect(body.message).toBe('La partita risulta già ferma: nessun comando inviato.');
    expect(posts()).toHaveLength(0);
    // GIANTS è stato contattato: l'attesa di 60 s parte
    expect(commandCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('scrive nel log una riga con lo stato HTTP e il rimando di GIANTS, senza segreti', async () => {
    giants({
      feed: feedReturns(feed),
      command: () =>
        new Response(null, { status: 303, headers: { Location: '/index.html?lang=en' } }),
    });
    const response = await handler(commandRequest({ command: name }));
    expect(response.status).toBe(204);
    const line = String(infoLog.mock.calls[0]?.[0]);
    expect(line).toContain(
      `Comando ${name}: GIANTS ha risposto con lo stato HTTP 303 verso /index.html, senza x-status`,
    );
    expect(line).not.toContain('lang=en');
    await expectNoSecrets(response);
  });

  // Chrome ottiene `x-status=-2` quando GIANTS esegue il comando: il numero finisce nel log, il resto del rimando no (D-118)
  it('scrive nel log il numero di x-status del rimando, e solo quello', async () => {
    giants({
      feed: feedReturns(feed),
      command: () =>
        new Response(null, {
          status: 303,
          headers: { Location: 'index.html?lang=en&x-status=-2' },
        }),
    });
    const response = await handler(commandRequest({ command: name }));
    expect(response.status).toBe(204);
    const line = String(infoLog.mock.calls[0]?.[0]);
    expect(line).toContain('verso /index.html, x-status -2');
    expect(line).not.toContain('lang=en');
    await expectNoSecrets(response);
  });

  it('se il feed non risponde lo stato è Irraggiungibile: 409 senza comando', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(T0);
    const { requests } = giants({ feed: hangs });
    const pending = handler(commandRequest({ command: name }));
    await vi.advanceTimersByTimeAsync(FEED_TIMEOUT_MS);
    const response = await pending;
    expect(response.status).toBe(409);
    const body = await readError(response);
    expect(body.error).toBe('STATE_CONFLICT');
    expect(body.message).toContain('non risponde');
    expect(requests).toHaveLength(1);
    expect(commandCooldownOf(response)).toBeUndefined();
  });

  it('se il feed risponde con un errore dà 502 FEED_UNAVAILABLE senza comando', async () => {
    const { requests } = giants({ feed: () => new Response('errore', { status: 500 }) });
    const response = await handler(commandRequest({ command: name }));
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('FEED_UNAVAILABLE');
    expect(requests).toHaveLength(1);
    expect(commandCooldownOf(response)).toBeUndefined();
    await expectNoSecrets(response);
  });

  it('con il login rifiutato dà 502 GIANTS_LOGIN_FAILED, senza comando, e apre l’attesa', async () => {
    const { posts } = giants({ login: () => new Response('vietato', { status: 403 }) });
    const response = await handler(commandRequest({ command: name }));
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('GIANTS_LOGIN_FAILED');
    expect(posts()).toHaveLength(0);
    // Ogni richiesta che arriva a GIANTS apre l'attesa, anche se poi fallisce
    expect(commandCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('con la pagina di accesso al posto della risposta dà 502 GIANTS_LOGIN_FAILED', async () => {
    giants({ command: () => new Response(LOGIN_PAGE) });
    const response = await handler(commandRequest({ command: name }));
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('GIANTS_LOGIN_FAILED');
    expect(commandCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('se GIANTS risponde con un errore dà 502 COMMAND_FAILED, un solo tentativo e apre l’attesa', async () => {
    const { posts } = giants({ command: () => new Response('errore', { status: 500 }) });
    const response = await handler(commandRequest({ command: name }));
    expect(response.status).toBe(502);
    const body = await readError(response);
    expect(body.error).toBe('COMMAND_FAILED');
    expect(body.message).toContain('controlla lo stato');
    // Nessun tentativo automatico (D-112)
    expect(posts()).toHaveLength(1);
    expect(commandCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('se il login non risponde in tempo dà 504 e dice che nessun comando è partito', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(T0);
    const { posts } = giants({ login: hangs });
    const pending = handler(commandRequest({ command: name }));
    await vi.advanceTimersByTimeAsync(GIANTS_TIMEOUT_MS);
    const response = await pending;
    expect(response.status).toBe(504);
    const body = await readError(response);
    expect(body.error).toBe('TIMEOUT');
    expect(body.message).toContain('nessun comando inviato');
    expect(posts()).toHaveLength(0);
    await expectNoSecrets(response);
  });

  it('se GIANTS non risponde in tempo dà 504 e dice che il comando potrebbe essere partito', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(T0);
    const { posts } = giants({ command: hangs });
    const pending = handler(commandRequest({ command: name }));
    await vi.advanceTimersByTimeAsync(GIANTS_TIMEOUT_MS);
    const response = await pending;
    expect(response.status).toBe(504);
    const body = await readError(response);
    expect(body.error).toBe('TIMEOUT');
    expect(body.message).toContain('potrebbe essere partito');
    expect(posts()).toHaveLength(1);
    expect(commandCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('un errore imprevisto dà 500 senza segreti e senza aprire l’attesa', async () => {
    vi.stubEnv('SESSION_SECRET', '');
    giants();
    const response = await handler(commandRequest({ command: name }));
    expect(response.status).toBe(500);
    expect((await readError(response)).error).toBe('INTERNAL');
    expect(commandCooldownOf(response)).toBeUndefined();
    await expectNoSecrets(response);
  });
});

describe('percorsi', () => {
  it('gli handler esportano solo POST (gli altri metodi li rifiuta Vercel con 405)', async () => {
    const stopModule = await import('../../api/server/stop');
    const restartModule = await import('../../api/server/restart');
    const startModule = await import('../../api/server/start');
    const settingsModule = await import('../../api/server/start-settings');
    expect(Object.keys(stopModule)).toEqual(['POST']);
    expect(Object.keys(restartModule)).toEqual(['POST']);
    expect(Object.keys(startModule)).toEqual(['POST']);
    expect(Object.keys(settingsModule)).toEqual(['GET']);
  });
});

// --- Avvia (T-50) --------------------------------------------------------------------------------

describe('POST /api/server/start', () => {
  const startRequest = (options: CommandRequestOptions = {}) =>
    commandRequest({ command: 'start', ...options });
  // Con la partita ferma il feed è senza partita (V-1) e la pagina GIANTS ha il form di avvio
  // Dopo Avvia la pagina mostra Stop e Restart: la verifica la legge così (D-117)
  const stopped = { feed: feedReturns(FEED_NO_GAME), homes: [HOME_STOPPED, HOME_RUNNING] };

  it('a partita ferma legge il feed, entra, legge la pagina, manda i campi del form e risponde 204', async () => {
    const { requests } = giantsThat(stopped);
    const response = await start(startRequest());

    expect(response.status).toBe(204);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    // Stato dal feed, login, pagina iniziale, comando, e la pagina riletta per verificare (D-117)
    expect(requests.map((request) => `${request.method} ${request.url.pathname}`)).toEqual([
      `GET ${FEED_STARTING_PATH}`,
      'GET /index.html',
      'GET /index.html',
      'POST /index.html',
      'GET /index.html',
    ]);
    expect(requests[1]?.url.searchParams.has('login')).toBe(true);
    expect(requests[2]?.url.search).toBe('?lang=en');
    expect(requests[2]?.cookie).toBe(`SessionID=${GIANTS_COOKIE}`);
    const command = requests[3];
    expect(command?.url.search).toBe('?lang=en');
    expect(command?.body).toBe(START_BODY);
    expect(command?.cookie).toBe(`SessionID=${GIANTS_COOKIE}`);
    const cooldown = commandCooldownOf(response);
    expect(cooldown).toContain('Max-Age=60');
    expect(cooldown).toContain('Path=/api/server');
    await expectNoSecrets(response);
  });

  it('con uno slot vuoto manda anche mappa, soldi, prestito e difficoltà', async () => {
    const html = HOME_STOPPED.replace(
      '<option value="1" selected="selected">',
      '<option value="1">',
    ).replace('<option value="3">', '<option value="3" selected="selected">');
    const { posts } = giantsThat({ ...stopped, homes: [html, HOME_RUNNING] });
    const response = await start(startRequest());
    expect(response.status).toBe(204);
    expect(posts()[0]?.body).toBe(
      'game_name=Partita+di+prova&admin_password=finta-admin-1&game_password=finta-gioco-2&savegame=3&map_start=FS25_Illschwang.zip_Illschwang&initialMoney=100000&initialLoan=0&economicDifficulty=3&mp_language=it&auto_save_interval=20&stats_interval=60&pause_game_if_empty=2&start_server=Start',
    );
  });

  it('non manda mai Save né le credenziali del form, e solo POST sul comando', async () => {
    const { requests } = giantsThat(stopped);
    await start(startRequest());
    const body = requests.find((request) => request.method === 'POST')?.body ?? '';
    expect(body).not.toContain('save' + '_settings');
    expect(body).not.toContain('stop_server');
    expect(requests.filter((request) => request.method === 'POST')).toHaveLength(1);
  });

  it('senza sessione risponde 401 e non contatta nessuno', async () => {
    const { fetch } = giantsThat(stopped);
    const response = await start(startRequest({ session: false }));
    expect(response.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['sbagliato', 'https://altro.example'],
    ['mancante', null],
  ])('con un Origin %s risponde 403 e non contatta nessuno', async (_case, origin) => {
    const { fetch } = giantsThat(stopped);
    const response = await start(startRequest({ origin }));
    expect(response.status).toBe(403);
    expect((await readError(response)).error).toBe('FORBIDDEN_ORIGIN');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('in Preview risponde 403 COMMANDS_DISABLED e non contatta nessuno', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    const { fetch } = giantsThat(stopped);
    const response = await start(startRequest());
    expect(response.status).toBe(403);
    expect((await readError(response)).error).toBe('COMMANDS_DISABLED');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('entro 60 s dall’ultimo comando risponde 429 e non contatta nessuno', async () => {
    const { fetch } = giantsThat(stopped);
    const cookie = cooldownCookie(SECRET, T0 - 10_000, COMMAND_COOLDOWN).split(';')[0] ?? '';
    const response = await start(startRequest({ cookies: [cookie] }));
    expect(response.status).toBe(429);
    expect((await readError(response)).retryAfterSec).toBe(50);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['in gioco', FEED_PLAYING, 'La partita è già avviata.'],
    ['in attesa di giocatori', FEED_WAITING, 'La partita è già avviata.'],
  ])('con la partita %s (feed) risponde 409 e non entra in GIANTS', async (_case, feed, text) => {
    const { requests } = giantsThat({ feed: feedReturns(feed) });
    const response = await start(startRequest());
    expect(response.status).toBe(409);
    const body = await readError(response);
    expect(body.error).toBe('STATE_CONFLICT');
    expect(body.message).toBe(text);
    expect(requests.map((request) => request.url.pathname)).toEqual([FEED_STARTING_PATH]);
    expect(commandCooldownOf(response)).toBeUndefined();
  });

  it('se il feed non risponde lo stato è Irraggiungibile: 409 senza comando', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(T0);
    const { requests } = giantsThat({ feed: hangs });
    const pending = start(startRequest());
    await vi.advanceTimersByTimeAsync(FEED_TIMEOUT_MS);
    const response = await pending;
    expect(response.status).toBe(409);
    expect((await readError(response)).message).toContain('non risponde');
    expect(requests).toHaveLength(1);
  });

  it('se la pagina GIANTS mostra la partita già in corso dà 409 e non manda il comando', async () => {
    const { posts } = giantsThat({ ...stopped, home: homeReturns(HOME_RUNNING) });
    const response = await start(startRequest());
    expect(response.status).toBe(409);
    const body = await readError(response);
    expect(body.error).toBe('STATE_CONFLICT');
    expect(body.message).toContain('già avviata');
    expect(posts()).toHaveLength(0);
    // GIANTS è stato contattato: l'attesa di 60 s parte
    expect(commandCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it.each([
    ['una pagina qualunque', '<html><body>niente</body></html>'],
    [
      'un form con un campo sconosciuto',
      HOME_STOPPED.replace(
        '<input class="button button-form-submit" type="submit" name="save_settings" value="Save">',
        '<input type="text" name="game_name" value="Nome-Segreto-9">' +
          '<input type="submit" name="start_server" value="Start">',
      ),
    ],
    [
      'un form con un valore fuori forma',
      HOME_STOPPED.replace(
        'name="stats_interval" value="60"',
        'name="stats_interval" value="60 x"',
      ),
    ],
  ])('con %s dà 502 COMMAND_FAILED, nessun comando, e il valore non esce', async (_case, html) => {
    const { posts } = giantsThat({ ...stopped, home: homeReturns(html) });
    const response = await start(startRequest());
    expect(response.status).toBe(502);
    const body = await readError(response);
    expect(body.error).toBe('COMMAND_FAILED');
    expect(body.message).toContain('impostazioni attese');
    expect(body.message).toContain('nessun comando inviato');
    expect(posts()).toHaveLength(0);
    expect(commandCooldownOf(response)).toBeDefined();
    const text = JSON.stringify(errorLog.mock.calls) + (await response.clone().text());
    expect(text).not.toContain('Nome-Segreto-9');
    await expectNoSecrets(response);
  });

  it('con il nome del campo sconosciuto nei log del server (per capire cosa è cambiato)', async () => {
    const html = HOME_STOPPED.replace(
      '<input class="button button-form-submit" type="submit" name="save_settings" value="Save">',
      '<input type="text" name="game_name" value="x"><input type="submit" name="start_server" value="Start">',
    );
    giantsThat({ ...stopped, home: homeReturns(html) });
    await start(startRequest());
    expect(JSON.stringify(errorLog.mock.calls)).toContain('game_name');
  });

  it('con la pagina di accesso al posto della pagina iniziale dà 502 GIANTS_LOGIN_FAILED', async () => {
    const { posts } = giantsThat({ ...stopped, home: homeReturns(LOGIN_PAGE) });
    const response = await start(startRequest());
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('GIANTS_LOGIN_FAILED');
    expect(posts()).toHaveLength(0);
    await expectNoSecrets(response);
  });

  it('con la pagina iniziale che risponde 500 dà 502, scrive che nessun comando è partito e non riprova', async () => {
    const { requests, posts } = giantsThat({
      ...stopped,
      home: () => new Response('errore', { status: 500 }),
    });
    const response = await start(startRequest());
    expect(response.status).toBe(502);
    const body = await readError(response);
    expect(body.error).toBe('COMMAND_FAILED');
    expect(body.message).toContain('nessun comando inviato');
    expect(posts()).toHaveLength(0);
    // Feed, login e una sola lettura della pagina
    expect(requests).toHaveLength(3);
    await expectNoSecrets(response);
  });

  it('se la pagina iniziale non risponde in tempo dà 504 e dice che nessun comando è partito', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(T0);
    const { posts } = giantsThat({ ...stopped, home: hangs });
    const pending = start(startRequest());
    await vi.advanceTimersByTimeAsync(GIANTS_TIMEOUT_MS);
    const response = await pending;
    expect(response.status).toBe(504);
    const body = await readError(response);
    expect(body.error).toBe('TIMEOUT');
    expect(body.message).toContain('nessun comando inviato');
    expect(posts()).toHaveLength(0);
  });

  it('se GIANTS risponde al comando con un errore dà 502 COMMAND_FAILED, un solo tentativo', async () => {
    const { posts } = giantsThat({
      ...stopped,
      command: () => new Response('errore', { status: 500 }),
    });
    const response = await start(startRequest());
    expect(response.status).toBe(502);
    const body = await readError(response);
    expect(body.error).toBe('COMMAND_FAILED');
    expect(body.message).toContain('controlla lo stato');
    expect(posts()).toHaveLength(1);
    expect(commandCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('se GIANTS non risponde al comando dà 504 e dice che potrebbe essere partito', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(T0);
    const { posts } = giantsThat({ ...stopped, command: hangs });
    const pending = start(startRequest());
    await vi.advanceTimersByTimeAsync(GIANTS_TIMEOUT_MS);
    const response = await pending;
    expect(response.status).toBe(504);
    expect((await readError(response)).message).toContain('potrebbe essere partito');
    expect(posts()).toHaveLength(1);
  });
});

// --- Verifica dell'esito sulla pagina GIANTS (D-117) -------------------------------------------------

/** Con i timer finti: lascia passare il tempo delle attese e dei limiti, poi restituisce la risposta. */
async function afterWaiting(pending: Promise<Response>): Promise<Response> {
  await vi.advanceTimersByTimeAsync(15_000);
  return pending;
}

function useFakeTimers(): void {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(T0);
}

describe('verifica dell’esito di Ferma e Avvia (D-117)', () => {
  const stopRequest = () => commandRequest({ command: 'stop' });
  const startRequest = () => commandRequest({ command: 'start' });

  it('Ferma: aspetta che la pagina mostri la partita ferma, poi risponde 204', async () => {
    useFakeTimers();
    // Pagina prima del comando, poi tre letture dopo: in corso, in corso, ferma
    const { requests } = giantsThat({
      feed: feedReturns(FEED_PLAYING),
      homes: [HOME_RUNNING, HOME_RUNNING, HOME_RUNNING, HOME_STOPPED],
    });
    const response = await afterWaiting(stop(stopRequest()));
    expect(response.status).toBe(204);
    const pages = requests.filter((request) => request.url.search === '?lang=en');
    expect(pages.filter((request) => request.method === 'GET')).toHaveLength(4);
    expect(String(infoLog.mock.calls[0]?.[0])).toContain(
      'pagina nelle letture: in corso, in corso, ferma',
    );
    await expectNoSecrets(response);
  });

  it('Ferma: se la pagina mostra ancora la partita in corso dà 502 COMMAND_FAILED, un solo comando, e apre l’attesa', async () => {
    useFakeTimers();
    const { requests, posts } = giantsThat({
      feed: feedReturns(FEED_PLAYING),
      homes: [HOME_RUNNING],
    });
    const response = await afterWaiting(stop(stopRequest()));
    expect(response.status).toBe(502);
    const body = await readError(response);
    expect(body.error).toBe('COMMAND_FAILED');
    expect(body.message).toBe(
      'GIANTS ha risposto, ma la partita risulta ancora in corso dopo 9 secondi. Aspetta un minuto e guarda lo stato: se non è cambiato, riprova Ferma. Se non funziona nemmeno al secondo tentativo, fermala dal pannello di GIANTS.',
    );
    // Nessun nuovo comando (D-112): un POST e quattro letture dopo, più quella di prima
    expect(posts()).toHaveLength(1);
    const reads = requests.filter((r) => r.method === 'GET' && r.url.search === '?lang=en');
    expect(reads).toHaveLength(5);
    expect(commandCooldownOf(response)).toBeDefined();
    expect(String(infoLog.mock.calls[0]?.[0])).toContain(
      'pagina nelle letture: in corso, in corso, in corso, in corso',
    );
    await expectNoSecrets(response);
  });

  it('Ferma: una lettura che fallisce dopo il comando vale «non ancora», non un errore', async () => {
    useFakeTimers();
    let reads = 0;
    giantsThat({
      feed: feedReturns(FEED_PLAYING),
      home: () => {
        reads += 1;
        if (reads === 1) return new Response(HOME_RUNNING);
        return reads === 2 ? new Response('errore', { status: 500 }) : new Response(HOME_STOPPED);
      },
    });
    const response = await afterWaiting(stop(stopRequest()));
    expect(response.status).toBe(204);
    expect(String(infoLog.mock.calls[0]?.[0])).toContain(
      'pagina nelle letture: illeggibile, ferma',
    );
  });

  it('Ferma: con una lettura dopo il comando che non risponde non aspetta oltre il limite', async () => {
    useFakeTimers();
    let reads = 0;
    const { posts } = giantsThat({
      feed: feedReturns(FEED_PLAYING),
      home: () => {
        reads += 1;
        return reads === 1 ? new Response(HOME_RUNNING) : new Promise<Response>(() => undefined);
      },
    });
    const pending = stop(stopRequest());
    // Ogni lettura può durare fino a 8 s: superato il limite di 11 s non se ne fanno altre
    await vi.advanceTimersByTimeAsync(60_000);
    const response = await pending;
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('COMMAND_FAILED');
    expect(posts()).toHaveLength(1);
    expect(reads).toBeLessThanOrEqual(4);
  });

  it('Avvia: risponde 204 se la pagina, dopo il comando, mostra la partita avviata', async () => {
    useFakeTimers();
    giantsThat({
      feed: feedReturns(FEED_NO_GAME),
      homes: [HOME_STOPPED, HOME_STOPPED, HOME_RUNNING],
    });
    const response = await afterWaiting(start(startRequest()));
    expect(response.status).toBe(204);
    expect(String(infoLog.mock.calls[0]?.[0])).toContain('pagina nelle letture: ferma, in corso');
    await expectNoSecrets(response);
  });

  it('Avvia: se la pagina mostra ancora la partita ferma dà 502 COMMAND_FAILED e un solo comando', async () => {
    useFakeTimers();
    const { posts } = giantsThat({ feed: feedReturns(FEED_NO_GAME), homes: [HOME_STOPPED] });
    const response = await afterWaiting(start(startRequest()));
    expect(response.status).toBe(502);
    const body = await readError(response);
    expect(body.error).toBe('COMMAND_FAILED');
    expect(body.message).toContain('la partita risulta ancora ferma dopo');
    expect(body.message).toContain('riprova Avvia');
    expect(body.message).toContain('avviala dal pannello di GIANTS');
    expect(posts()).toHaveLength(1);
    expect(commandCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('Riavvia non rilegge la pagina dopo il comando: non c’è un esito da verificare', async () => {
    const { requests } = giantsThat({ feed: feedReturns(FEED_WAITING), homes: [HOME_RUNNING] });
    const response = await restart(commandRequest({ command: 'restart' }));
    expect(response.status).toBe(204);
    expect(requests.at(-1)?.method).toBe('POST');
  });
});

describe('GET /api/server/start-settings', () => {
  const settingsRequest = (options: { session?: boolean; method?: string } = {}) => {
    const headers = new Headers();
    if (options.session !== false) {
      headers.set('cookie', `${SESSION_COOKIE_NAME}=${createSessionToken(USER, SECRET)}`);
    }
    return new Request('https://sito.example/api/server/start-settings', {
      method: options.method ?? 'GET',
      headers,
    });
  };

  it('dà le impostazioni con cui parte la partita: login e pagina iniziale, nient’altro', async () => {
    const { requests } = giantsThat();
    const response = await startSettings(settingsRequest());
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect((await response.clone().json()) as StartSettings).toEqual({
      slot: 1,
      mapName: 'Illschwang',
      isNewGame: false,
      language: 'Italiano',
      autoSaveMinutes: 20,
      pauseIfEmpty: true,
      crossplay: false,
    });
    // Né il feed né un comando: solo lettura
    expect(requests.map((request) => `${request.method} ${request.url.pathname}`)).toEqual([
      'GET /index.html',
      'GET /index.html',
    ]);
    expect(requests[1]?.url.search).toBe('?lang=en');
    // Non apre l'attesa dei comandi
    expect(commandCooldownOf(response)).toBeUndefined();
    await expectNoSecrets(response);
  });

  it('non fa passare i soldi del salvataggio', async () => {
    giantsThat();
    const text = await (await startSettings(settingsRequest())).text();
    expect(text).not.toContain('1450000');
  });

  it('senza sessione risponde 401 e non contatta nessuno', async () => {
    const { fetch } = giantsThat();
    const response = await startSettings(settingsRequest({ session: false }));
    expect(response.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('in Preview risponde 403 COMMANDS_DISABLED e non contatta GIANTS', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    const { fetch } = giantsThat();
    const response = await startSettings(settingsRequest());
    expect(response.status).toBe(403);
    expect((await readError(response)).error).toBe('COMMANDS_DISABLED');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('con un metodo diverso da GET risponde 405', async () => {
    const { fetch } = giantsThat();
    const response = await startSettings(settingsRequest({ method: 'POST' }));
    expect(response.status).toBe(405);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('con la partita già in corso dà 409', async () => {
    giantsThat({ home: homeReturns(HOME_RUNNING) });
    const response = await startSettings(settingsRequest());
    expect(response.status).toBe(409);
    const body = await readError(response);
    expect(body.error).toBe('STATE_CONFLICT');
    // Una lettura non invia nulla: il testo non parla di comandi
    expect(body.message).toBe('La partita risulta già avviata.');
  });

  it('con un form di avvio sconosciuto dà 502 COMMAND_FAILED', async () => {
    giantsThat({ home: homeReturns('<html><body>niente</body></html>') });
    const response = await startSettings(settingsRequest());
    expect(response.status).toBe(502);
    const body = await readError(response);
    expect(body.error).toBe('COMMAND_FAILED');
    expect(body.message).toBe('La pagina del server non ha le impostazioni attese.');
    await expectNoSecrets(response);
  });

  it('con la pagina iniziale che risponde 500 dà 502 e un testo che non parla di comandi', async () => {
    giantsThat({ home: () => new Response('errore', { status: 500 }) });
    const response = await startSettings(settingsRequest());
    expect(response.status).toBe(502);
    expect((await readError(response)).message).toBe(
      'Non sono riuscito a leggere la pagina del server. Riprova tra poco.',
    );
  });

  it('con il login rifiutato dà 502 GIANTS_LOGIN_FAILED', async () => {
    giantsThat({ login: () => new Response('vietato', { status: 403 }) });
    const response = await startSettings(settingsRequest());
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('GIANTS_LOGIN_FAILED');
    await expectNoSecrets(response);
  });

  it('se GIANTS non risponde in tempo dà 504', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(T0);
    giantsThat({ home: hangs });
    const pending = startSettings(settingsRequest());
    await vi.advanceTimersByTimeAsync(GIANTS_TIMEOUT_MS);
    const response = await pending;
    expect(response.status).toBe(504);
    const body = await readError(response);
    expect(body.error).toBe('TIMEOUT');
    expect(body.message).toBe('Il server non ha risposto in tempo. Riprova tra poco.');
  });

  it('un errore imprevisto dà 500 senza segreti', async () => {
    vi.stubEnv('SESSION_SECRET', '');
    giantsThat();
    const response = await startSettings(settingsRequest());
    expect(response.status).toBe(500);
    expect((await readError(response)).error).toBe('INTERNAL');
    await expectNoSecrets(response);
  });
});
