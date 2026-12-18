// Integrazione di GET /api/mods/installed e POST /api/mods/activate|deactivate|delete (T-51; 02-design.md §3.2,
// §6.5; R-45; D-109, D-117, D-119): la gestione delle mod dal sito, in una sola funzione `api/mods/[action].ts`.
// fetch è sempre finto: nessun contatto con il server di gioco né con l'interfaccia GIANTS (P-03).
// Gli indirizzi finti usano `.invalid`, un dominio che per standard non esiste mai (RFC 2606).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { GET, POST } from '../../api/mods/[action]';
import type { ApiError, InstalledModsResponse, ModsActionResponse } from '../../shared/api-types';
import { COMMAND_COOLDOWN, MOD_COOLDOWN, cooldownCookie } from '../../server/auth/cooldown';
import { SESSION_COOKIE_NAME, createSessionToken } from '../../server/auth/session';
import { MOD_COMMAND_TIMEOUT_MS } from '../../server/sources/giants-control';
import { GIANTS_MODS_TIMEOUT_MS } from '../../server/sources/giants-web';
import { MODS_PAGE, removeMod, setActive, setOnline } from '../support/mods-page';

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
// Il feed vero a partita ferma (11/12, V-1): nessun attributo, otto slot vuoti e nessuna mod
const FEED_NO_GAME = readFileSync(join(fixtures, 'feed-fermo.xml'), 'utf8');
const SAVEGAME = readFileSync(join(fixtures, 'careerSavegame.xml'));
const FEED_PATH = '/feed/dedicated-server-stats.xml';
const SAVEGAME_PATH = '/feed/dedicated-server-savegame.html';

const LOGIN_PAGE =
  '<html><body><form method="post" action="index.html"><input type="text" name="username">' +
  '<input type="password" name="password"></form></body></html>';

// Le cinque mod del fixture: House e Warrior attive, Silver non attiva, Station e Silo attive e bloccate
const HOUSE = 'FS25_ExampleHouse.zip';
const WARRIOR = 'FS25_ExampleWarrior.zip';
const SILVER = 'FS25_ExampleSilver.zip';
const STATION = 'FS25_ExampleStation.zip';
const SILO = 'FS25_ExampleSilo.zip';

const T0 = Date.UTC(2026, 11, 11, 12, 0, 0);

// --- Richieste e interfaccia GIANTS finta -------------------------------------------------------

type Route = 'installed' | 'activate' | 'deactivate' | 'delete';

interface RequestOptions {
  session?: boolean;
  origin?: string | null;
  cookies?: string[];
  method?: string;
  /** Il corpo come testo; un oggetto diventa JSON. */
  body?: unknown;
}

function modRequest(route: string, { body, ...options }: RequestOptions = {}): Request {
  const {
    session = true,
    origin = 'https://sito.example',
    cookies = [],
    method = 'POST',
  } = options;
  const parts = [...cookies];
  if (session) parts.unshift(`${SESSION_COOKIE_NAME}=${createSessionToken(USER, SECRET)}`);
  const headers = new Headers();
  if (parts.length > 0) headers.set('cookie', parts.join('; '));
  if (origin !== null && method !== 'GET') headers.set('origin', origin);
  const text =
    typeof body === 'string' ? body : body === undefined ? undefined : JSON.stringify(body);
  return new Request(`https://sito.example/api/mods/${route}`, {
    method,
    headers,
    body: method === 'GET' ? undefined : text,
  });
}

const installedRequest = (options: RequestOptions = {}): Request =>
  modRequest('installed', { method: 'GET', ...options });

const act = (route: Route, body: unknown, options: RequestOptions = {}): Promise<Response> =>
  POST(modRequest(route, { body, ...options }));

interface Seen {
  method: string;
  url: URL;
  cookie: string | null;
  body: string | null;
}

type Reply = () => Response | Promise<Response>;

interface Giants {
  feed?: Reply;
  savegame?: Reply;
  login?: Reply;
  /** Le pagine Mod una dopo l'altra, l'ultima ripetuta: quella di prima dell'azione e quelle riletta dopo. */
  pages?: readonly (string | Reply)[];
  /** Risposta al comando (POST `/index.html` o `/mods.html`). */
  command?: Reply;
}

const returns =
  (body: BodyInit): Reply =>
  () =>
    new Response(body);
const loginOk: Reply = () =>
  new Response(null, {
    status: 302,
    headers: [
      ['Location', '/index.html'],
      ['Set-Cookie', `SessionID=${GIANTS_COOKIE}; Path=/`],
    ],
  });
// Come GIANTS: un 303 a qualunque POST (D-117)
const commandOk: Reply = () =>
  new Response(null, { status: 303, headers: { Location: 'index.html?lang=en&x-status=-2' } });
const httpError =
  (status: number): Reply =>
  () =>
    new Response(`errore ${GIANTS_COOKIE} ${GIANTS_PASSWORD}`, { status });
const networkFailure: Reply = () => {
  throw new TypeError('fetch failed http://giants.invalid:8080', {
    cause: Object.assign(new Error('connect giants.invalid'), { code: 'ECONNREFUSED' }),
  });
};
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
  let pageReads = 0;
  const pages = replies.pages ?? [MODS_PAGE];
  const pageReply: Reply = () => {
    const page = pages[Math.min(pageReads++, pages.length - 1)] ?? '';
    return typeof page === 'function' ? page() : new Response(page);
  };
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    requests.push({
      method,
      url,
      cookie: new Headers(init?.headers).get('cookie'),
      body: init?.body instanceof URLSearchParams ? init.body.toString() : null,
    });
    const reply = ((): Reply => {
      if (url.pathname === FEED_PATH) return replies.feed ?? returns(FEED_NO_GAME);
      if (url.pathname === SAVEGAME_PATH) return replies.savegame ?? returns(SAVEGAME);
      if (method === 'POST') return replies.command ?? commandOk;
      if (url.pathname === '/index.html' && url.searchParams.has('login')) {
        return replies.login ?? loginOk;
      }
      if (url.pathname === '/mods.html') return pageReply;
      return () => new Response('non trovato', { status: 404 });
    })();
    return abortable(Promise.resolve(reply()), init?.signal);
  });
  vi.stubGlobal('fetch', fetch);
  return {
    fetch,
    requests,
    posts: () => requests.filter((request) => request.method === 'POST'),
    pageReads: () => requests.filter((r) => r.method === 'GET' && r.url.pathname === '/mods.html'),
  };
}

async function readError(response: Response): Promise<ApiError> {
  return (await response.clone().json()) as ApiError;
}

/** La riga `Set-Cookie` del cooldown delle mod, se c'è. */
function modCooldownOf(response: Response): string | undefined {
  return response.headers
    .getSetCookie()
    .find((line) => line.startsWith(`${MOD_COOLDOWN.cookieName}=`));
}

let errorLog: MockInstance<typeof console.error>;
let infoLog: MockInstance<typeof console.info>;

/** Corpo, header e log non devono contenere nessun valore segreto. */
async function expectNoSecrets(response: Response): Promise<void> {
  const headers = [...response.headers].map(([name, value]) => `${name}: ${value}`).join('\n');
  const setCookies = response.headers.getSetCookie().join('\n');
  const logs = JSON.stringify([...errorLog.mock.calls, ...infoLog.mock.calls]);
  const text = (await response.clone().text()) + headers + setCookies + logs;
  for (const secret of SECRETS) expect(text).not.toContain(secret);
}

function useFakeTimers(): void {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(T0);
}

/** Con i timer finti: lascia passare le attese e i limiti, poi restituisce la risposta. */
async function afterWaiting(pending: Promise<Response>, ms = 120_000): Promise<Response> {
  await vi.advanceTimersByTimeAsync(ms);
  return pending;
}

beforeEach(() => {
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  infoLog = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// --- GET /api/mods/installed --------------------------------------------------------------------

describe('GET /api/mods/installed', () => {
  it('legge la pagina Mod e il salvataggio, e restituisce l’elenco senza aprire nessuna attesa', async () => {
    const { requests } = giantsThat();
    const response = await GET(installedRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = (await response.clone().json()) as InstalledModsResponse;
    expect(body.checkedAt).toBe(new Date(T0).toISOString());
    expect(body.mods.map((mod) => mod.file)).toEqual([HOUSE, WARRIOR, SILVER, STATION, SILO]);
    expect(body.mods.find((mod) => mod.file === SILO)?.neededBy).toEqual([
      'FS25_ExampleMap.zip',
      'FS25_ExampleWall.zip',
    ]);
    // I nomi tecnici del salvataggio, senza i DLC
    expect(body.savegameMods).toContain('FS25_BigWhiteCowBarn');
    expect(body.savegameMods?.some((name) => name.startsWith('pdlc_'))).toBe(false);
    // Login, pagina Mod e salvataggio: nessun feed di stato, nessun comando
    expect(requests.map((r) => `${r.method} ${r.url.pathname}`).sort()).toEqual([
      `GET ${SAVEGAME_PATH}`,
      'GET /index.html',
      'GET /mods.html',
    ]);
    expect(requests.find((r) => r.url.pathname === '/mods.html')?.cookie).toBe(
      `SessionID=${GIANTS_COOKIE}`,
    );
    expect(response.headers.getSetCookie()).toEqual([]);
    await expectNoSecrets(response);
  });

  it('funziona anche a partita accesa: il feed di stato non si legge', async () => {
    const { requests } = giantsThat({ feed: returns(FEED_PLAYING), pages: [setOnline(MODS_PAGE)] });
    const response = await GET(installedRequest());
    expect(response.status).toBe(200);
    expect(requests.some((r) => r.url.pathname === FEED_PATH)).toBe(false);
  });

  it('con il salvataggio illeggibile risponde lo stesso, con savegameMods null', async () => {
    giantsThat({ savegame: networkFailure });
    const response = await GET(installedRequest());
    expect(response.status).toBe(200);
    expect(((await response.clone().json()) as InstalledModsResponse).savegameMods).toBeNull();
    await expectNoSecrets(response);
  });

  it('senza sessione risponde 401 e non contatta nessuno', async () => {
    const { fetch } = giantsThat();
    const response = await GET(installedRequest({ session: false }));
    expect(response.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['preview', 'development', ''])(
    'con VERCEL_ENV=«%s» risponde 403 COMMANDS_DISABLED e non contatta nessuno',
    async (env) => {
      vi.stubEnv('VERCEL_ENV', env);
      const { fetch } = giantsThat();
      const response = await GET(installedRequest());
      expect(response.status).toBe(403);
      expect((await readError(response)).error).toBe('COMMANDS_DISABLED');
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('con un altro metodo risponde 405 e non contatta nessuno', async () => {
    const { fetch } = giantsThat();
    const response = await POST(modRequest('installed', { body: {} }));
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['il login rifiutato (401)', { login: httpError(401) }, 502, 'GIANTS_LOGIN_FAILED'],
    [
      'la pagina di accesso al posto della pagina Mod',
      { pages: [LOGIN_PAGE] },
      502,
      'GIANTS_LOGIN_FAILED',
    ],
    ['GIANTS non raggiungibile al login', { login: networkFailure }, 502, 'COMMAND_FAILED'],
    ['la pagina Mod che risponde 500', { pages: [httpError(500)] }, 502, 'COMMAND_FAILED'],
    [
      'una pagina Mod che non è quella attesa',
      { pages: ['<html>altro</html>'] },
      502,
      'COMMAND_FAILED',
    ],
  ] as [string, Giants, number, ApiError['error']][])(
    'con %s dà un errore senza segreti',
    async (_case, replies, status, code) => {
      giantsThat(replies);
      const response = await GET(installedRequest());
      expect(response.status).toBe(status);
      const body = await readError(response);
      expect(body.error).toBe(code);
      await expectNoSecrets(response);
    },
  );

  it('con una pagina Mod che non è quella attesa il messaggio dice il motivo, senza segreti (D-123)', async () => {
    giantsThat({ pages: ['<html>altro</html>'] });
    const response = await GET(installedRequest());
    expect(response.status).toBe(502);
    expect((await readError(response)).message).toMatch(/non ha il formato atteso \(.+\)/);
    await expectNoSecrets(response);
  });

  it('senza risposta dalla pagina Mod entro 25 s risponde 504', async () => {
    useFakeTimers();
    giantsThat({ pages: [hangs] });
    const pending = GET(installedRequest());
    await vi.advanceTimersByTimeAsync(GIANTS_MODS_TIMEOUT_MS - 1000);
    let done = false;
    void pending.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    const response = await afterWaiting(pending, 2000);
    expect(response.status).toBe(504);
    expect((await readError(response)).error).toBe('TIMEOUT');
    await expectNoSecrets(response);
  });
});

// --- POST: protezioni e corpo ---------------------------------------------------------------------

describe.each(['activate', 'deactivate', 'delete'] as const)(
  'POST /api/mods/%s: protezioni',
  (route) => {
    // Un corpo che la pagina del fixture accetta: Silver non è attiva, House sì
    const good =
      route === 'delete' ? { file: SILVER } : { files: [route === 'activate' ? SILVER : HOUSE] };

    it('senza sessione risponde 401 e non contatta nessuno', async () => {
      const { fetch } = giantsThat();
      const response = await act(route, good, { session: false });
      expect(response.status).toBe(401);
      expect(fetch).not.toHaveBeenCalled();
    });

    it.each([
      ['sbagliato', 'https://altro.example'],
      ['mancante', null],
    ])('con un Origin %s risponde 403 e non contatta nessuno', async (_case, origin) => {
      const { fetch } = giantsThat();
      const response = await act(route, good, { origin });
      expect(response.status).toBe(403);
      expect((await readError(response)).error).toBe('FORBIDDEN_ORIGIN');
      expect(fetch).not.toHaveBeenCalled();
    });

    it.each(['preview', 'development', ''])(
      'con VERCEL_ENV=«%s» risponde 403 COMMANDS_DISABLED e non contatta nessuno',
      async (env) => {
        vi.stubEnv('VERCEL_ENV', env);
        const { fetch } = giantsThat();
        const response = await act(route, good);
        expect(response.status).toBe(403);
        expect((await readError(response)).error).toBe('COMMANDS_DISABLED');
        expect(fetch).not.toHaveBeenCalled();
      },
    );

    it('entro 60 s dall’ultima azione sulle mod risponde 429 e non contatta nessuno', async () => {
      const { fetch } = giantsThat();
      const cookie = cooldownCookie(SECRET, T0 - 10_000, MOD_COOLDOWN).split(';')[0] ?? '';
      const response = await act(route, good, { cookies: [cookie] });
      expect(response.status).toBe(429);
      const body = await readError(response);
      expect(body.error).toBe('COOLDOWN');
      expect(body.retryAfterSec).toBe(50);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('l’attesa dei comandi del server non blocca le mod: sono due conti separati', async () => {
      useFakeTimers();
      const { posts } = giantsThat();
      const cookie = cooldownCookie(SECRET, T0 - 10_000, COMMAND_COOLDOWN).split(';')[0] ?? '';
      const response = await afterWaiting(act(route, good, { cookies: [cookie] }));
      // La pagina non cambia, quindi non è un 200: conta che non sia un 429 e che il comando sia partito
      expect(response.status).not.toBe(429);
      expect(posts()).toHaveLength(1);
    });

    it('con un altro metodo risponde 405 e non contatta nessuno', async () => {
      const { fetch } = giantsThat();
      const response = await GET(modRequest(route, { method: 'GET' }));
      expect(response.status).toBe(405);
      expect(response.headers.get('Allow')).toBe('POST');
      expect(fetch).not.toHaveBeenCalled();
    });
  },
);

describe('POST /api/mods/…: corpo non valido', () => {
  it.each([
    ['activate', 'vuoto', ''],
    ['activate', 'non JSON', 'files=1'],
    ['activate', 'un array', [SILVER]],
    ['activate', 'senza files', {}],
    ['activate', 'con file al posto di files', { file: SILVER }],
    ['activate', 'con files che non è un array', { files: SILVER }],
    ['activate', 'con un campo in più', { files: [SILVER], extra: 1 }],
    ['activate', 'con nessun file', { files: [] }],
    [
      'activate',
      'con sei file',
      { files: ['A', 'B', 'C', 'D', 'E', 'F'].map((l) => `FS25_${l}.zip`) },
    ],
    ['activate', 'con un file ripetuto', { files: [SILVER, SILVER] }],
    ['activate', 'con un valore che non è testo', { files: [3] }],
    ['activate', 'con un nome con la barra', { files: ['../FS25_Uno.zip'] }],
    ['activate', 'con un DLC', { files: ['pdlc_extra.dlc'] }],
    ['deactivate', 'con un nome con uno spazio', { files: ['FS25 Uno.zip'] }],
    ['delete', 'senza file', {}],
    ['delete', 'con files al posto di file', { files: [SILVER] }],
    ['delete', 'con due file', { file: [SILVER, HOUSE] }],
    ['delete', 'con un file vuoto', { file: '' }],
    ['delete', 'con un percorso', { file: 'mods/FS25_Uno.zip' }],
    ['delete', 'troppo lungo', { file: `${'a'.repeat(3000)}.zip` }],
  ] as [Route, string, unknown][])(
    '%s: %s → 400 INVALID_REQUEST, nessun contatto',
    async (route, _case, body) => {
      const { fetch } = giantsThat();
      const response = await act(route, body);
      expect(response.status).toBe(400);
      expect((await readError(response)).error).toBe('INVALID_REQUEST');
      // Nessuna attesa: non si è contattato nessuno
      expect(modCooldownOf(response)).toBeUndefined();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('una rotta sconosciuta risponde 404 e non contatta nessuno', async () => {
    const { fetch } = giantsThat();
    for (const route of ['altro', 'save', 'delete/x']) {
      const response = await POST(modRequest(route, { body: {} }));
      expect(response.status).toBe(404);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
});

// --- POST: stato del server ---------------------------------------------------------------------

describe('POST /api/mods/…: solo a partita ferma', () => {
  it.each([
    ['in gioco', returns(FEED_PLAYING), 'ferma prima la partita'],
    ['irraggiungibile', networkFailure, 'non risponde'],
  ])(
    'con la partita %s risponde 409 e non entra in GIANTS né apre l’attesa',
    async (_case, feed, text) => {
      const { requests } = giantsThat({ feed });
      const response = await act('activate', { files: [SILVER] });
      expect(response.status).toBe(409);
      const body = await readError(response);
      expect(body.error).toBe('STATE_CONFLICT');
      expect(body.message).toContain(text);
      expect(requests.map((r) => r.url.pathname)).toEqual([FEED_PATH]);
      expect(modCooldownOf(response)).toBeUndefined();
    },
  );

  it('con il feed che risponde 500 dà 502 e non entra in GIANTS', async () => {
    const { requests } = giantsThat({ feed: httpError(500) });
    const response = await act('activate', { files: [SILVER] });
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('FEED_UNAVAILABLE');
    expect(requests.map((r) => r.url.pathname)).toEqual([FEED_PATH]);
    await expectNoSecrets(response);
  });
});

// --- POST: controlli sulla pagina Mod, prima dell'invio ---------------------------------------------

describe('POST /api/mods/…: la pagina Mod fa rifiutare l’azione prima dell’invio', () => {
  // La pagina è stata letta: nessun comando, e nessuna attesa, perché nulla è cambiato e l'elenco si rilegge subito
  it.each([
    ['la pagina dice ONLINE', 'activate', { files: [SILVER] }, [setOnline(MODS_PAGE)], 'accesa'],
    [
      'una mod non c’è più',
      'activate',
      { files: [SILVER, 'FS25_Sparita.zip'] },
      [MODS_PAGE],
      'non è più sul server',
    ],
    [
      'la mod da eliminare non c’è più',
      'delete',
      { file: 'FS25_Sparita.zip' },
      [MODS_PAGE],
      'non è più sul server',
    ],
    ['la mod è già attiva', 'activate', { files: [HOUSE] }, [MODS_PAGE], 'risulta già attive'],
    [
      'una delle mod è già attiva',
      'activate',
      { files: [SILVER, HOUSE] },
      [MODS_PAGE],
      'risulta già attive',
    ],
    [
      'la mod non è attiva',
      'deactivate',
      { files: [SILVER] },
      [MODS_PAGE],
      'risulta già non attive',
    ],
    [
      'una mod richiesta da altre non si disattiva',
      'deactivate',
      { files: [HOUSE, STATION] },
      [MODS_PAGE],
      'Non si può disattivare FS25_ExampleStation',
    ],
    [
      'una mod richiesta da altre non si elimina',
      'delete',
      { file: SILO },
      [MODS_PAGE],
      'Non si può eliminare FS25_ExampleSilo',
    ],
  ] as [string, Route, unknown, string[], string][])(
    '%s → 409 senza comando né attesa',
    async (_case, route, body, pages, text) => {
      const { posts, pageReads } = giantsThat({ pages });
      const response = await act(route, body);
      expect(response.status).toBe(409);
      const error = await readError(response);
      expect(error.error).toBe('STATE_CONFLICT');
      expect(error.message).toContain(text);
      expect(error.message).toContain('Nessuna modifica fatta');
      expect(posts()).toHaveLength(0);
      expect(pageReads()).toHaveLength(1);
      expect(modCooldownOf(response)).toBeUndefined();
      await expectNoSecrets(response);
    },
  );

  it('una mod bloccata si può attivare: il blocco riguarda solo disattivare ed eliminare', async () => {
    useFakeTimers();
    // Station risulta attiva nel fixture: la si disattiva e riattiva sul sito solo se GIANTS lo permette; qui si prova che
    // il controllo dei blocchi non scatta per Attiva con una mod già non attiva e bloccata
    const page = setActive(MODS_PAGE, STATION, false);
    const { posts } = giantsThat({ pages: [page, setActive(page, STATION, true)] });
    const response = await afterWaiting(act('activate', { files: [STATION] }));
    expect(response.status).toBe(200);
    expect(posts()).toHaveLength(1);
  });
});

// --- POST: le tre azioni -------------------------------------------------------------------------

describe('POST /api/mods/…: le azioni riescono', () => {
  it('activate: manda le caselle di Attiva e il pulsante, rilegge la pagina e risponde 200 con l’elenco riletto', async () => {
    useFakeTimers();
    const after = setActive(setActive(MODS_PAGE, SILVER, true), HOUSE, true);
    const { requests } = giantsThat({ pages: [setActive(MODS_PAGE, HOUSE, false), after] });
    // Attiva Silver e House (House la rendiamo non attiva nella pagina di partenza)
    const response = await afterWaiting(act('activate', { files: [SILVER, HOUSE] }));

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = (await response.clone().json()) as ModsActionResponse;
    expect(body.checkedAt).toBe(new Date(T0).toISOString());
    expect(body.mods.filter((mod) => mod.active).map((mod) => mod.file)).toContain(SILVER);
    // Stato dal feed, login, pagina Mod, comando, rilettura
    expect(requests.map((r) => `${r.method} ${r.url.pathname}`)).toEqual([
      `GET ${FEED_PATH}`,
      'GET /index.html',
      'GET /mods.html',
      'POST /index.html',
      'GET /mods.html',
    ]);
    expect(requests[1]?.url.searchParams.has('login')).toBe(true);
    const command = requests[3];
    expect(command?.url.search).toBe('?lang=en');
    expect(command?.body).toBe(
      `modactivate_${SILVER}=on&modactivate_${HOUSE}=on&activate_mods=Activate`,
    );
    expect(command?.cookie).toBe(`SessionID=${GIANTS_COOKIE}`);
    // L'attesa di 60 s è quella delle mod, solo sul percorso delle mod
    const cooldown = modCooldownOf(response);
    expect(cooldown).toContain('Max-Age=60');
    expect(cooldown).toContain('Path=/api/mods');
    expect(
      response.headers.getSetCookie().some((c) => c.startsWith(COMMAND_COOLDOWN.cookieName)),
    ).toBe(false);
    expect(String(infoLog.mock.calls[0]?.[0])).toContain(
      'Mod activate (2): GIANTS ha risposto con lo stato HTTP 303',
    );
    expect(String(infoLog.mock.calls[0]?.[0])).toContain('x-status -2');
    expect(String(infoLog.mock.calls[0]?.[0])).toContain('pagina nelle letture: 2 su 2');
    await expectNoSecrets(response);
  });

  it('deactivate: manda le caselle di Disattiva e il pulsante, e risponde 200', async () => {
    useFakeTimers();
    const after = setActive(setActive(MODS_PAGE, HOUSE, false), WARRIOR, false);
    const { posts } = giantsThat({ pages: [MODS_PAGE, after] });
    const response = await afterWaiting(act('deactivate', { files: [HOUSE, WARRIOR] }));

    expect(response.status).toBe(200);
    const body = (await response.clone().json()) as ModsActionResponse;
    expect(body.mods.find((mod) => mod.file === HOUSE)?.active).toBe(false);
    expect(posts().map((r) => `${r.url.pathname} ${String(r.body)}`)).toEqual([
      `/index.html moddeactivate_${HOUSE}=on&moddeactivate_${WARRIOR}=on&deactivate_mods=Deactivate`,
    ]);
  });

  it.each([
    ['non attiva', SILVER, 'deleteinactive'],
    ['attiva', HOUSE, 'deleteactive'],
  ])(
    'delete di una mod %s: POST /mods.html con il solo pulsante %s, e la riga sparisce',
    async (_case, file, field) => {
      useFakeTimers();
      const { posts } = giantsThat({ pages: [MODS_PAGE, removeMod(MODS_PAGE, file)] });
      const response = await afterWaiting(act('delete', { file }));

      expect(response.status).toBe(200);
      const body = (await response.clone().json()) as ModsActionResponse;
      expect(body.mods.map((mod) => mod.file)).not.toContain(file);
      expect(posts().map((r) => `${r.url.pathname}${r.url.search} ${String(r.body)}`)).toEqual([
        `/mods.html?lang=en ${field}=${file}`,
      ]);
    },
  );

  it('aspetta che la pagina mostri il risultato: se la prima rilettura è ancora quella vecchia riprova più tardi', async () => {
    useFakeTimers();
    const after = setActive(MODS_PAGE, SILVER, true);
    const { posts, pageReads } = giantsThat({ pages: [MODS_PAGE, MODS_PAGE, MODS_PAGE, after] });
    const response = await afterWaiting(act('activate', { files: [SILVER] }));
    expect(response.status).toBe(200);
    // Una lettura prima, tre dopo; un solo comando (D-112)
    expect(pageReads()).toHaveLength(4);
    expect(posts()).toHaveLength(1);
    expect(String(infoLog.mock.calls[0]?.[0])).toContain(
      'pagina nelle letture: 0 su 1, 0 su 1, 1 su 1',
    );
  });
});

// --- POST: l'azione non riesce -------------------------------------------------------------------

describe('POST /api/mods/…: l’azione non riesce o non si sa', () => {
  it('GIANTS risponde ma la pagina non cambia: 502 COMMAND_FAILED, un solo comando, attesa aperta', async () => {
    useFakeTimers();
    const { posts, pageReads } = giantsThat({ pages: [MODS_PAGE] });
    const response = await afterWaiting(act('deactivate', { files: [HOUSE] }));
    expect(response.status).toBe(502);
    const body = await readError(response);
    expect(body.error).toBe('COMMAND_FAILED');
    expect(body.message).toBe(
      "GIANTS ha risposto, ma la mod risulta ancora attive. Aspetta un minuto e aggiorna l'elenco: se non è cambiato, riprova.",
    );
    // Nessun nuovo comando (D-112): un POST, una lettura prima e le riletture dopo (subito, +3 s, +5 s)
    expect(posts()).toHaveLength(1);
    expect(pageReads()).toHaveLength(4);
    expect(modCooldownOf(await Promise.resolve(response))).toBeDefined();
    expect(String(infoLog.mock.calls[0]?.[0])).toContain(
      'pagina nelle letture: 0 su 1, 0 su 1, 0 su 1',
    );
    await expectNoSecrets(response);
  });

  it('solo una parte delle mod cambia: lo dice con i numeri', async () => {
    useFakeTimers();
    const half = setActive(MODS_PAGE, HOUSE, false);
    giantsThat({ pages: [MODS_PAGE, half] });
    const response = await afterWaiting(act('deactivate', { files: [HOUSE, WARRIOR] }));
    expect(response.status).toBe(502);
    expect((await readError(response)).message).toBe(
      "GIANTS ha eseguito solo 1 mod su 2 (disattivate). Aggiorna l'elenco e rifai l'azione per le altre.",
    );
  });

  it('se la pagina non si rilegge dopo l’azione lo dice, senza dire che è fallita', async () => {
    useFakeTimers();
    giantsThat({ pages: [MODS_PAGE, httpError(500)] });
    const response = await afterWaiting(act('activate', { files: [SILVER] }));
    expect(response.status).toBe(502);
    expect((await readError(response)).message).toContain('non sono riuscito a rileggere');
    expect(modCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('delete: se la riga c’è ancora dopo l’azione dice che la mod è ancora sul server', async () => {
    useFakeTimers();
    giantsThat({ pages: [MODS_PAGE] });
    const response = await afterWaiting(act('delete', { file: SILVER }));
    expect(response.status).toBe(502);
    expect((await readError(response)).message).toContain('ancora sul server');
  });

  it('il login GIANTS rifiutato: 502 GIANTS_LOGIN_FAILED, attesa aperta, nessun comando', async () => {
    const { posts } = giantsThat({ login: httpError(401) });
    const response = await act('activate', { files: [SILVER] });
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('GIANTS_LOGIN_FAILED');
    expect(posts()).toHaveLength(0);
    expect(modCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('un errore di rete sulla pagina prima dell’azione dice «nessuna modifica fatta»', async () => {
    const { posts } = giantsThat({ pages: [networkFailure] });
    const response = await act('activate', { files: [SILVER] });
    expect(response.status).toBe(502);
    const body = await readError(response);
    expect(body.error).toBe('COMMAND_FAILED');
    expect(body.message).toContain('nessuna modifica fatta');
    expect(posts()).toHaveLength(0);
    await expectNoSecrets(response);
  });

  it('la pagina di accesso al posto della pagina Mod: sessione rifiutata', async () => {
    giantsThat({ pages: [LOGIN_PAGE] });
    const response = await act('activate', { files: [SILVER] });
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('GIANTS_LOGIN_FAILED');
  });

  it.each([
    ['un errore di rete', networkFailure],
    ['uno stato 500', httpError(500)],
  ])(
    '%s sul comando: 502 che dice che la modifica potrebbe non essere eseguita, senza riprovare',
    async (_case, command) => {
      const { posts } = giantsThat({ command });
      const response = await act('activate', { files: [SILVER] });
      expect(response.status).toBe(502);
      const body = await readError(response);
      expect(body.error).toBe('COMMAND_FAILED');
      expect(body.message).toContain('potrebbe non essere stata eseguita');
      expect(posts()).toHaveLength(1);
      expect(modCooldownOf(response)).toBeDefined();
      await expectNoSecrets(response);
    },
  );

  it('un rimando verso un altro host dà 502 e non lo segue', async () => {
    const { fetch } = giantsThat({
      command: () =>
        new Response(null, { status: 302, headers: { Location: 'http://altro.invalid/x' } }),
    });
    const response = await act('activate', { files: [SILVER] });
    expect(response.status).toBe(502);
    expect(fetch.mock.calls.some(([url]) => String(url).includes('altro.invalid'))).toBe(false);
    await expectNoSecrets(response);
  });

  it('senza risposta al comando entro 15 s dà 504 e dice che la modifica potrebbe essere partita', async () => {
    useFakeTimers();
    const { posts } = giantsThat({ command: hangs });
    const pending = act('activate', { files: [SILVER] });
    await vi.advanceTimersByTimeAsync(MOD_COMMAND_TIMEOUT_MS - 1000);
    let done = false;
    void pending.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);
    const response = await afterWaiting(pending, 2000);
    expect(response.status).toBe(504);
    const body = await readError(response);
    expect(body.error).toBe('TIMEOUT');
    expect(body.message).toContain('potrebbe essere stata eseguita lo stesso');
    expect(posts()).toHaveLength(1);
    expect(modCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('GIANTS_WEB_PASSWORD mancante: 500 senza attesa e senza contattare GIANTS', async () => {
    vi.stubEnv('GIANTS_WEB_PASSWORD', undefined as unknown as string);
    const { fetch } = giantsThat();
    const response = await act('activate', { files: [SILVER] });
    expect(response.status).toBe(500);
    expect((await readError(response)).error).toBe('INTERNAL');
    expect(modCooldownOf(response)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });
});
