// Integrazione di POST /api/server/stop e /api/server/restart (T-49; 02-design.md §3.2, §6.5; R-44; D-108, D-112).
// fetch è sempre finto: nessun contatto con il server di gioco né con l'interfaccia GIANTS (P-03).
// Gli indirizzi finti usano `.invalid`, un dominio che per standard non esiste mai (RFC 2606).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { POST as restart } from '../../api/server/restart';
import { POST as stop } from '../../api/server/stop';
import type { ApiError } from '../../shared/api-types';
import { COMMAND_COOLDOWN, cooldownCookie } from '../../server/auth/cooldown';
import { SESSION_COOKIE_NAME, createSessionToken } from '../../server/auth/session';
import { FEED_TIMEOUT_MS } from '../../server/sources/feed';
import { GIANTS_TIMEOUT_MS } from '../../server/sources/giants-web';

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
// Forma del feed senza partita DA VERIFICARE (V-1): per ora nome e mappa vuoti (§4.1, D-51)
const FEED_NO_GAME = '<Server name="" mapName="" version="1.0.0.0"/>';
const FEED_STARTING_PATH = '/feed/dedicated-server-stats.xml';

const LOGIN_PAGE =
  '<html><body><form method="post" action="index.html"><input type="text" name="username">' +
  '<input type="password" name="password"></form></body></html>';

const T0 = Date.UTC(2026, 11, 7, 12, 0, 0);

// --- Richieste e interfaccia GIANTS finta -------------------------------------------------------

interface CommandRequestOptions {
  command?: 'stop' | 'restart';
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
  /** Risposta al login (GET `/index.html`). */
  login?: Reply;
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
      if (url.pathname === '/index.html') return replies.login ?? loginOk;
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

describe.each([
  ['stop', stop, 'stop_server=Stop', FEED_PLAYING],
  ['restart', restart, 'restart_server=Restart', FEED_WAITING],
] as const)('POST /api/server/%s', (name, handler, expectedBody, feed) => {
  it('con tutto in regola: legge il feed, entra, manda il comando, risponde 204 e apre l’attesa', async () => {
    const { requests } = giantsThat({ feed: feedReturns(feed) });
    const response = await handler(commandRequest({ command: name }));

    expect(response.status).toBe(204);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    // Prima lo stato, poi il login, poi il comando: nient'altro
    expect(requests.map((request) => `${request.method} ${request.url.pathname}`)).toEqual([
      `GET ${FEED_STARTING_PATH}`,
      'GET /index.html',
      'POST /index.html',
    ]);
    const command = requests[2];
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
    const { fetch } = giantsThat();
    const response = await handler(commandRequest({ command: name, session: false }));
    expect(response.status).toBe(401);
    expect((await readError(response)).error).toBe('UNAUTHENTICATED');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['sbagliato', 'https://altro.example'],
    ['mancante', null],
  ])('con un Origin %s risponde 403 e non contatta nessuno', async (_case, origin) => {
    const { fetch } = giantsThat();
    const response = await handler(commandRequest({ command: name, origin }));
    expect(response.status).toBe(403);
    expect((await readError(response)).error).toBe('FORBIDDEN_ORIGIN');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['preview', 'development', ''])(
    'con VERCEL_ENV=«%s» risponde 403 COMMANDS_DISABLED e non contatta nessuno',
    async (env) => {
      vi.stubEnv('VERCEL_ENV', env);
      const { fetch } = giantsThat();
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
    const { fetch } = giantsThat();
    const response = await handler(commandRequest({ command: name }));
    expect(response.status).toBe(403);
    expect((await readError(response)).error).toBe('COMMANDS_DISABLED');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('entro 60 s dall’ultimo comando risponde 429 e non contatta nessuno', async () => {
    const { fetch } = giantsThat();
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
    const { requests } = giantsThat({ feed: feedReturns(FEED_NO_GAME) });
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

  it('se il feed non risponde lo stato è Irraggiungibile: 409 senza comando', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(T0);
    const { requests } = giantsThat({ feed: hangs });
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
    const { requests } = giantsThat({ feed: () => new Response('errore', { status: 500 }) });
    const response = await handler(commandRequest({ command: name }));
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('FEED_UNAVAILABLE');
    expect(requests).toHaveLength(1);
    expect(commandCooldownOf(response)).toBeUndefined();
    await expectNoSecrets(response);
  });

  it('con il login rifiutato dà 502 GIANTS_LOGIN_FAILED, senza comando, e apre l’attesa', async () => {
    const { posts } = giantsThat({ login: () => new Response('vietato', { status: 403 }) });
    const response = await handler(commandRequest({ command: name }));
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('GIANTS_LOGIN_FAILED');
    expect(posts()).toHaveLength(0);
    // Ogni richiesta che arriva a GIANTS apre l'attesa, anche se poi fallisce
    expect(commandCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('con la pagina di accesso al posto della risposta dà 502 GIANTS_LOGIN_FAILED', async () => {
    giantsThat({ command: () => new Response(LOGIN_PAGE) });
    const response = await handler(commandRequest({ command: name }));
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('GIANTS_LOGIN_FAILED');
    expect(commandCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('se GIANTS risponde con un errore dà 502 COMMAND_FAILED, un solo tentativo e apre l’attesa', async () => {
    const { posts } = giantsThat({ command: () => new Response('errore', { status: 500 }) });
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

  it('se GIANTS non risponde in tempo dà 504 e dice che il comando potrebbe essere partito', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(T0);
    const { posts } = giantsThat({ command: hangs });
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
    giantsThat();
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
    expect(Object.keys(stopModule)).toEqual(['POST']);
    expect(Object.keys(restartModule)).toEqual(['POST']);
  });
});
