// Integrazione di GET /api/mods/installed|catalog e POST /api/mods/activate|deactivate|delete|install (T-51, T-52;
// 02-design.md §3.2, §6.5; R-45; D-109, D-117, D-119, D-120): la gestione delle mod dal sito, in una sola funzione
// `api/mods/[action].ts`. fetch è sempre finto: nessun contatto con il server di gioco né con l'interfaccia GIANTS (P-03).
// Gli indirizzi finti usano `.invalid`, un dominio che per standard non esiste mai (RFC 2606).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { GET, POST } from '../../api/mods/[action]';
import type {
  ApiError,
  InstalledModsResponse,
  ModHubCatalogResponse,
  ModInstallResponse,
  ModsActionResponse,
} from '../../shared/api-types';
import { COMMAND_COOLDOWN, MOD_COOLDOWN, cooldownCookie } from '../../server/auth/cooldown';
import { SESSION_COOKIE_NAME, createSessionToken } from '../../server/auth/session';
import {
  INSTALL_COMMAND_TIMEOUT_MS,
  MOD_COMMAND_TIMEOUT_MS,
} from '../../server/sources/giants-control';
import { GIANTS_MODS_TIMEOUT_MS } from '../../server/sources/giants-web';
import { withCatalog } from '../support/modhub-catalog';
import { MODS_PAGE, addMod, removeMod, setActive, setOnline } from '../support/mods-page';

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

// La mod da installare: il numero del catalogo finto e il file che compare sul server (T-52)
const MOD_ID = '366198';
const ORION = 'FS25_OrionFinta.zip';

const T0 = Date.UTC(2026, 11, 11, 12, 0, 0);

// --- Richieste e interfaccia GIANTS finta -------------------------------------------------------

type Route = 'installed' | 'activate' | 'deactivate' | 'delete' | 'install';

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

describe.each(['activate', 'deactivate', 'delete', 'install'] as const)(
  'POST /api/mods/%s: protezioni',
  (route) => {
    // Un corpo che la pagina del fixture accetta: Silver non è attiva, House sì
    const good =
      route === 'install'
        ? { id: MOD_ID }
        : route === 'delete'
          ? { file: SILVER }
          : { files: [route === 'activate' ? SILVER : HOUSE] };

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
    ['install', 'vuoto', ''],
    ['install', 'non JSON', `id=${MOD_ID}`],
    ['install', 'un array', [MOD_ID]],
    ['install', 'senza id', {}],
    ['install', 'con un id che è un numero e non un testo', { id: 366198 }],
    ['install', 'con un id vuoto', { id: '' }],
    ['install', 'con un id con lo zero davanti', { id: '0123' }],
    ['install', 'con un id di dieci cifre', { id: '1234567890' }],
    ['install', 'con un id che non è un numero', { id: 'abc' }],
    [
      'install',
      'con un link al posto dell’id',
      { id: 'https://www.farming-simulator.com/mod.php?mod_id=1' },
    ],
    ['install', 'con files al posto di id', { files: [SILVER] }],
    ['install', 'con un campo in più', { id: MOD_ID, extra: 1 }],
    ['install', 'con due id', { id: [MOD_ID, '2'] }],
    ['install', 'troppo lungo', { id: '1'.repeat(3000) }],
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

// --- GET /api/mods/catalog ------------------------------------------------------------------------

const catalogRequest = (query = '', options: RequestOptions = {}): Request =>
  modRequest(`catalog${query}`, { method: 'GET', ...options });

describe('GET /api/mods/catalog', () => {
  it('con una sola lettura della pagina Mod dà il catalogo e i file già sul server, senza attese', async () => {
    const { requests } = giantsThat({ pages: [withCatalog()] });
    const response = await GET(catalogRequest());

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = (await response.clone().json()) as ModHubCatalogResponse;
    expect(body.checkedAt).toBe(new Date(T0).toISOString());
    expect([body.category, body.page, body.from, body.to, body.total]).toEqual([1, 1, 1, 3, 5058]);
    expect(body.categories).toHaveLength(12);
    expect(body.categories[0]).toEqual({ id: 1, label: 'All' });
    expect(body.entries.map((entry) => entry.id)).toEqual(['366198', '372670', '378104']);
    expect(body.entries[1]).toMatchObject({
      file: 'FS25_StazioneFinta.zip',
      author: 'Rossi & Bianchi',
      deps: ['Precision Farming', 'Altra Mod'],
    });
    // Le mod già presenti sul server, per segnare «Già sul server»
    expect(body.installedFiles).toEqual([HOUSE, WARRIOR, SILVER, STATION, SILO]);
    // Solo login e pagina Mod: nessun feed, nessun salvataggio, nessun comando, nessuna attesa
    expect(requests.map((r) => `${r.method} ${r.url.pathname}${r.url.search}`)).toEqual([
      expect.stringContaining('GET /index.html?'),
      'GET /mods.html?lang=en',
    ]);
    expect(requests[1]?.cookie).toBe(`SessionID=${GIANTS_COOKIE}`);
    expect(response.headers.getSetCookie()).toEqual([]);
    await expectNoSecrets(response);
  });

  it('manda a GIANTS la categoria e la pagina chieste, e le ripete nella risposta', async () => {
    const { requests } = giantsThat({
      pages: [withCatalog(MODS_PAGE, undefined, { from: 501, to: 503, total: 5058 })],
    });
    const response = await GET(catalogRequest('?category=14&page=3'));

    expect(response.status).toBe(200);
    const body = (await response.clone().json()) as ModHubCatalogResponse;
    expect([body.category, body.page, body.from, body.to]).toEqual([14, 3, 501, 503]);
    const page = requests.find((r) => r.url.pathname === '/mods.html');
    expect(page?.url.search).toBe('?lang=en&category=14&page=3');
    expect(page?.body).toBeNull();
    await expectNoSecrets(response);
  });

  it('con un solo parametro manda solo quello', async () => {
    const { requests } = giantsThat({ pages: [withCatalog()] });
    const response = await GET(catalogRequest('?page=2'));
    expect(response.status).toBe(200);
    expect(requests.find((r) => r.url.pathname === '/mods.html')?.url.search).toBe(
      '?lang=en&page=2',
    );
    const body = (await response.clone().json()) as ModHubCatalogResponse;
    expect([body.category, body.page]).toEqual([1, 2]);
  });

  it('funziona anche a partita accesa: è solo una lettura', async () => {
    const { requests } = giantsThat({
      feed: returns(FEED_PLAYING),
      pages: [setOnline(withCatalog())],
    });
    const response = await GET(catalogRequest());
    expect(response.status).toBe(200);
    expect(requests.some((r) => r.url.pathname === FEED_PATH)).toBe(false);
  });

  it.each([
    'category=0',
    'category=abc',
    'category=100',
    'category=-1',
    'category=',
    'category=1.5',
    'category=3&category=4',
    'page=0',
    'page=10000',
    'page=abc',
    'page=',
    'page=2&page=3',
    'category=%20',
  ])('con «?%s» risponde 400 INVALID_REQUEST e non contatta nessuno', async (query) => {
    const { fetch } = giantsThat({ pages: [withCatalog()] });
    const response = await GET(catalogRequest(`?${query}`));
    expect(response.status).toBe(400);
    expect((await readError(response)).error).toBe('INVALID_REQUEST');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('un parametro che non conosce lo ignora e non lo manda a GIANTS', async () => {
    const { requests } = giantsThat({ pages: [withCatalog()] });
    const response = await GET(catalogRequest('?category=3&startmoddownload=366198&x=1'));
    expect(response.status).toBe(200);
    expect(requests.find((r) => r.url.pathname === '/mods.html')?.url.search).toBe(
      '?lang=en&category=3',
    );
    expect(requests.some((r) => r.method === 'POST')).toBe(false);
  });

  it('senza sessione risponde 401 e non contatta nessuno', async () => {
    const { fetch } = giantsThat();
    const response = await GET(catalogRequest('', { session: false }));
    expect(response.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['preview', 'development', ''])(
    'con VERCEL_ENV=«%s» risponde 403 COMMANDS_DISABLED e non contatta nessuno',
    async (env) => {
      vi.stubEnv('VERCEL_ENV', env);
      const { fetch } = giantsThat();
      const response = await GET(catalogRequest());
      expect(response.status).toBe(403);
      expect((await readError(response)).error).toBe('COMMANDS_DISABLED');
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('con un altro metodo risponde 405 e non contatta nessuno', async () => {
    const { fetch } = giantsThat();
    const response = await POST(modRequest('catalog', { body: {} }));
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('l’attesa delle mod non blocca la lettura del catalogo', async () => {
    giantsThat({ pages: [withCatalog()] });
    const cookie = cooldownCookie(SECRET, T0 - 10_000, MOD_COOLDOWN).split(';')[0] ?? '';
    const response = await GET(catalogRequest('', { cookies: [cookie] }));
    expect(response.status).toBe(200);
  });

  it.each([
    ['il login rifiutato (401)', { login: httpError(401) }, 502, 'GIANTS_LOGIN_FAILED'],
    [
      'la pagina di accesso al posto della pagina Mod',
      { pages: [LOGIN_PAGE] },
      502,
      'GIANTS_LOGIN_FAILED',
    ],
    ['GIANTS non raggiungibile', { login: networkFailure }, 502, 'COMMAND_FAILED'],
    ['la pagina Mod che risponde 500', { pages: [httpError(500)] }, 502, 'COMMAND_FAILED'],
    [
      'una pagina Mod senza catalogo',
      { pages: [MODS_PAGE.slice(0, MODS_PAGE.indexOf('<h2 id="newMods">'))] },
      502,
      'COMMAND_FAILED',
    ],
  ] as [string, Giants, number, ApiError['error']][])(
    'con %s dà un errore senza segreti',
    async (_case, replies, status, code) => {
      giantsThat(replies);
      const response = await GET(catalogRequest());
      expect(response.status).toBe(status);
      expect((await readError(response)).error).toBe(code);
      await expectNoSecrets(response);
    },
  );

  it('a partita accesa e senza catalogo nella pagina risponde 409 con il motivo chiaro, senza attese (D-123)', async () => {
    giantsThat({ pages: [setOnline(MODS_PAGE.slice(0, MODS_PAGE.indexOf('<h2 id="newMods">')))] });
    const response = await GET(catalogRequest());
    expect(response.status).toBe(409);
    const body = await readError(response);
    expect(body.error).toBe('STATE_CONFLICT');
    expect(body.message).toContain('Ferma la partita');
    expect(response.headers.get('Set-Cookie')).toBeNull();
    await expectNoSecrets(response);
  });

  describe('quando GIANTS risponde con la sezione vuota (D-125, D-126)', () => {
    const emptyNotice =
      '<h2 id="newMods">New Mods</h2><div>No new mods are available at the moment</div>';
    const emptyPage = MODS_PAGE.slice(0, MODS_PAGE.indexOf('<h2 id="newMods">')) + emptyNotice;

    it('rilegge tre volte nella stessa sessione, poi risponde 409 con la frase di GIANTS e le letture fatte', async () => {
      useFakeTimers();
      for (const page of [emptyPage, setOnline(emptyPage)]) {
        const { pageReads, requests } = giantsThat({ pages: [page] });
        const response = await afterWaiting(GET(catalogRequest()));
        expect(response.status).toBe(409);
        const body = await readError(response);
        expect(body.error).toBe('STATE_CONFLICT');
        expect(body.message).toBe(
          'GIANTS non elenca nessuna mod nel catalogo ModHub: la sua pagina, letta 3 volte, dice sempre «No new mods are available at the moment». Riprova più tardi.',
        );
        expect(pageReads()).toHaveLength(3);
        // Una sola sessione: un solo login e lo stesso cookie in tutte le letture
        expect(requests.filter((r) => r.url.searchParams.has('login'))).toHaveLength(1);
        expect(new Set(pageReads().map((r) => r.cookie)).size).toBe(1);
        await expectNoSecrets(response);
      }
    });

    it('se la lista compare alla seconda lettura risponde 200 con il catalogo', async () => {
      useFakeTimers();
      const { pageReads } = giantsThat({ pages: [emptyPage, withCatalog()] });
      const response = await afterWaiting(GET(catalogRequest()));
      expect(response.status).toBe(200);
      const body = (await response.clone().json()) as ModHubCatalogResponse;
      expect(body.entries.map((entry) => entry.id)).toEqual(['366198', '372670', '378104']);
      expect(pageReads()).toHaveLength(2);
    });

    it('se la lista compare alla terza lettura risponde 200 e non ne fa una quarta', async () => {
      useFakeTimers();
      const { pageReads } = giantsThat({ pages: [emptyPage, emptyPage, withCatalog()] });
      const response = await afterWaiting(GET(catalogRequest()));
      expect(response.status).toBe(200);
      expect(pageReads()).toHaveLength(3);
    });

    it('le riletture aspettano 3 s e poi altri 3 s, non partono tutte insieme', async () => {
      useFakeTimers();
      const { pageReads } = giantsThat({ pages: [emptyPage] });
      const pending = GET(catalogRequest());
      await vi.advanceTimersByTimeAsync(2_900);
      expect(pageReads()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(200);
      expect(pageReads()).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(2_700);
      expect(pageReads()).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(300);
      expect(pageReads()).toHaveLength(3);
      expect((await pending).status).toBe(409);
    });

    it('se la prima lettura ha già preso più di 20 s non rilegge e dice «una volta»', async () => {
      useFakeTimers();
      const slow = (): Response => {
        vi.setSystemTime(Date.now() + 25_000);
        return new Response(emptyPage);
      };
      const { pageReads } = giantsThat({ pages: [slow] });
      const response = await afterWaiting(GET(catalogRequest()));
      expect(response.status).toBe(409);
      expect((await readError(response)).message).toContain('letta una volta');
      expect(pageReads()).toHaveLength(1);
    });

    it('con la partita accesa e senza sezione, o con un formato diverso, non rilegge', async () => {
      useFakeTimers();
      const online = setOnline(MODS_PAGE.slice(0, MODS_PAGE.indexOf('<h2 id="newMods">')));
      const other =
        MODS_PAGE.slice(0, MODS_PAGE.indexOf('<h2 id="newMods">')) +
        '<h2 id="newMods">New Mods</h2><p>Altro testo</p>';
      for (const page of [online, other]) {
        const { pageReads } = giantsThat({ pages: [page] });
        await afterWaiting(GET(catalogRequest()));
        expect(pageReads()).toHaveLength(1);
      }
    });
  });

  it('legge la pagina come il browser: nessun parametro per «All» e la prima pagina, header di Chrome (D-126)', async () => {
    const { fetch } = giantsThat({ pages: [withCatalog()] });
    const response = await GET(catalogRequest('?category=1&page=1'));
    expect(response.status).toBe(200);
    const call = fetch.mock.calls.find(
      ([input]) => new URL(String(input)).pathname === '/mods.html',
    );
    expect(new URL(String(call?.[0])).search).toBe('?lang=en');
    const headers = new Headers(call?.[1]?.headers);
    expect(headers.get('user-agent')).toBe('Mozilla/5.0 (compatible; FS25-Monitor)');
    expect(headers.get('accept')).toContain('text/html');
    expect(headers.get('accept-language')).toBe('en');
    expect(headers.get('upgrade-insecure-requests')).toBe('1');
    expect(headers.get('referer')).toBe('http://giants.invalid:8080/mods.html?lang=en');
    expect(headers.get('cookie')).not.toBeNull();
  });

  it.each([
    ['?category=1&page=2', '?lang=en&page=2'],
    ['?category=10&page=1', '?lang=en&category=10'],
    ['?category=10&page=3', '?lang=en&category=10&page=3'],
    ['?category=1', '?lang=en'],
    ['', '?lang=en'],
  ])('con %s chiede a GIANTS %s, come i link della pagina (D-126)', async (query, expected) => {
    const { pageReads } = giantsThat({ pages: [withCatalog()] });
    await GET(catalogRequest(query));
    expect(pageReads()[0]?.url.search).toBe(expected);
  });

  it('a partita ferma e senza catalogo il messaggio dice cosa manca, con un testo fisso (D-123)', async () => {
    giantsThat({ pages: [MODS_PAGE.slice(0, MODS_PAGE.indexOf('<h2 id="newMods">'))] });
    const response = await GET(catalogRequest());
    expect(response.status).toBe(502);
    const body = await readError(response);
    expect(body.error).toBe('COMMAND_FAILED');
    expect(body.message).toBe(
      'La pagina delle mod del server non ha il formato atteso (manca il catalogo).',
    );
    await expectNoSecrets(response);
  });

  it('senza risposta dalla pagina Mod entro 25 s risponde 504', async () => {
    useFakeTimers();
    giantsThat({ pages: [hangs] });
    const pending = GET(catalogRequest());
    const response = await afterWaiting(pending, GIANTS_MODS_TIMEOUT_MS + 1000);
    expect(response.status).toBe(504);
    expect((await readError(response)).error).toBe('TIMEOUT');
    await expectNoSecrets(response);
  });
});

// --- POST /api/mods/install -----------------------------------------------------------------------

describe('POST /api/mods/install: solo a partita ferma', () => {
  it.each([
    ['in gioco', returns(FEED_PLAYING), 'ferma prima la partita'],
    ['irraggiungibile', networkFailure, 'non risponde'],
  ])(
    'con la partita %s risponde 409 e non entra in GIANTS né apre l’attesa',
    async (_case, feed, text) => {
      const { requests } = giantsThat({ feed });
      const response = await act('install', { id: MOD_ID });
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
    const response = await act('install', { id: MOD_ID });
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('FEED_UNAVAILABLE');
    expect(requests.map((r) => r.url.pathname)).toEqual([FEED_PATH]);
    await expectNoSecrets(response);
  });

  it('se la pagina Mod dice ONLINE risponde 409 senza comando né attesa', async () => {
    const { posts, pageReads } = giantsThat({ pages: [setOnline(MODS_PAGE)] });
    const response = await act('install', { id: MOD_ID });
    expect(response.status).toBe(409);
    const error = await readError(response);
    expect(error.error).toBe('STATE_CONFLICT');
    expect(error.message).toContain('accesa');
    expect(error.message).toContain('Nessuna modifica fatta');
    expect(posts()).toHaveLength(0);
    expect(pageReads()).toHaveLength(1);
    expect(modCooldownOf(response)).toBeUndefined();
    await expectNoSecrets(response);
  });
});

describe('POST /api/mods/install: la mod arriva', () => {
  it('manda startmoddownload, rilegge la pagina e risponde 200 con i file nuovi', async () => {
    useFakeTimers();
    const { requests } = giantsThat({ pages: [MODS_PAGE, addMod(MODS_PAGE, ORION)] });
    const response = await afterWaiting(act('install', { id: MOD_ID }));

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = (await response.clone().json()) as ModInstallResponse;
    expect(body.checkedAt).toBe(new Date(T0).toISOString());
    expect(body.added).toEqual([ORION]);
    expect(body.mods.map((mod) => mod.file)).toContain(ORION);
    expect(body.mods).toHaveLength(6);
    // Stato dal feed, login, pagina Mod, comando, rilettura
    expect(requests.map((r) => `${r.method} ${r.url.pathname}`)).toEqual([
      `GET ${FEED_PATH}`,
      'GET /index.html',
      'GET /mods.html',
      'POST /mods.html',
      'GET /mods.html',
    ]);
    const command = requests[3];
    expect(command?.url.search).toBe('?lang=en');
    expect(command?.body).toBe(`startmoddownload=${MOD_ID}`);
    expect(command?.cookie).toBe(`SessionID=${GIANTS_COOKIE}`);
    // L'attesa è quella di 60 s delle mod, solo sul percorso delle mod
    const cooldown = modCooldownOf(response);
    expect(cooldown).toContain('Max-Age=60');
    expect(cooldown).toContain('Path=/api/mods');
    const log = String(infoLog.mock.calls[0]?.[0]);
    expect(log).toContain('Mod install (1): GIANTS ha risposto con lo stato HTTP 303');
    expect(log).toContain('pagina nelle letture: 1 nuove');
    // Né il numero né il nome della mod nel log
    expect(log).not.toContain(MOD_ID);
    expect(log).not.toContain(ORION);
    await expectNoSecrets(response);
  });

  it('aspetta che la mod compaia: se la prima rilettura è ancora quella vecchia riprova più tardi', async () => {
    useFakeTimers();
    const { posts, pageReads } = giantsThat({
      pages: [MODS_PAGE, MODS_PAGE, addMod(MODS_PAGE, ORION)],
    });
    const response = await afterWaiting(act('install', { id: MOD_ID }));
    expect(response.status).toBe(200);
    expect(((await response.clone().json()) as ModInstallResponse).added).toEqual([ORION]);
    // Una lettura prima, due dopo; un solo comando
    expect(pageReads()).toHaveLength(3);
    expect(posts()).toHaveLength(1);
    expect(String(infoLog.mock.calls[0]?.[0])).toContain('pagina nelle letture: 0 nuove, 1 nuove');
  });

  it('se GIANTS scarica anche le dipendenze elenca tutti i file nuovi', async () => {
    useFakeTimers();
    const two = addMod(addMod(MODS_PAGE, ORION), 'FS25_StazioneFinta.zip');
    giantsThat({ pages: [MODS_PAGE, two] });
    const response = await afterWaiting(act('install', { id: MOD_ID }));
    expect(response.status).toBe(200);
    const body = (await response.clone().json()) as ModInstallResponse;
    expect([...body.added].sort()).toEqual(['FS25_OrionFinta.zip', 'FS25_StazioneFinta.zip']);
  });

  it('una lettura che fallisce non impedisce di vedere la mod nella successiva', async () => {
    useFakeTimers();
    giantsThat({ pages: [MODS_PAGE, httpError(500), addMod(MODS_PAGE, ORION)] });
    const response = await afterWaiting(act('install', { id: MOD_ID }));
    expect(response.status).toBe(200);
    expect(((await response.clone().json()) as ModInstallResponse).added).toEqual([ORION]);
    expect(String(infoLog.mock.calls[0]?.[0])).toContain(
      'pagina nelle letture: illeggibile, 1 nuove',
    );
  });
});

describe('POST /api/mods/install: la mod non compare o non si sa', () => {
  it('la pagina non cambia: 200 con added vuoto, non un errore; un solo comando, attesa aperta', async () => {
    useFakeTimers();
    const { posts, pageReads } = giantsThat({ pages: [MODS_PAGE] });
    const response = await afterWaiting(act('install', { id: MOD_ID }));

    // Un download lento, un id che non esiste o una mod già presente non cambiano l'elenco: il sito non può dirlo (D-120)
    expect(response.status).toBe(200);
    const body = (await response.clone().json()) as ModInstallResponse;
    expect(body.added).toEqual([]);
    expect(body.mods).toHaveLength(5);
    // Nessun nuovo comando: un POST, una lettura prima e le riletture dopo (subito, +3 s, +5 s)
    expect(posts()).toHaveLength(1);
    expect(pageReads()).toHaveLength(4);
    expect(modCooldownOf(response)).toBeDefined();
    expect(String(infoLog.mock.calls[0]?.[0])).toContain(
      'pagina nelle letture: 0 nuove, 0 nuove, 0 nuove',
    );
    await expectNoSecrets(response);
  });

  it('una mod che sparisce dall’elenco non conta come nuova', async () => {
    useFakeTimers();
    giantsThat({ pages: [MODS_PAGE, removeMod(MODS_PAGE, SILVER)] });
    const response = await afterWaiting(act('install', { id: MOD_ID }));
    expect(response.status).toBe(200);
    expect(((await response.clone().json()) as ModInstallResponse).added).toEqual([]);
  });

  it('se la pagina non si rilegge dopo l’invio lo dice, senza dire che è fallita', async () => {
    useFakeTimers();
    giantsThat({ pages: [MODS_PAGE, httpError(500)] });
    const response = await afterWaiting(act('install', { id: MOD_ID }));
    expect(response.status).toBe(502);
    const body = await readError(response);
    expect(body.error).toBe('COMMAND_FAILED');
    expect(body.message).toContain('non sono riuscito a rileggere');
    expect(modCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('il login GIANTS rifiutato: 502 GIANTS_LOGIN_FAILED, attesa aperta, nessun comando', async () => {
    const { posts } = giantsThat({ login: httpError(401) });
    const response = await act('install', { id: MOD_ID });
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('GIANTS_LOGIN_FAILED');
    expect(posts()).toHaveLength(0);
    expect(modCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('un errore di rete sulla pagina prima dell’invio dice «nessuna modifica fatta»', async () => {
    const { posts } = giantsThat({ pages: [networkFailure] });
    const response = await act('install', { id: MOD_ID });
    expect(response.status).toBe(502);
    const body = await readError(response);
    expect(body.error).toBe('COMMAND_FAILED');
    expect(body.message).toContain('nessuna modifica fatta');
    expect(posts()).toHaveLength(0);
    await expectNoSecrets(response);
  });

  it('la pagina di accesso al posto della pagina Mod: sessione rifiutata', async () => {
    giantsThat({ pages: [LOGIN_PAGE] });
    const response = await act('install', { id: MOD_ID });
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('GIANTS_LOGIN_FAILED');
  });

  it.each([
    ['un errore di rete', networkFailure],
    ['uno stato 500', httpError(500)],
  ])(
    '%s sul comando: 502 che dice che l’installazione potrebbe non essere partita, senza riprovare',
    async (_case, command) => {
      const { posts } = giantsThat({ command });
      const response = await act('install', { id: MOD_ID });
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
    const response = await act('install', { id: MOD_ID });
    expect(response.status).toBe(502);
    expect(fetch.mock.calls.some(([url]) => String(url).includes('altro.invalid'))).toBe(false);
    await expectNoSecrets(response);
  });

  it('senza risposta al comando entro 60 s dà 504 e dice che potrebbe essere partito', async () => {
    useFakeTimers();
    const { posts } = giantsThat({ command: hangs });
    const pending = act('install', { id: MOD_ID });
    // Più tempo delle azioni sulle mod: GIANTS potrebbe rispondere solo dopo il download
    expect(INSTALL_COMMAND_TIMEOUT_MS).toBeGreaterThan(MOD_COMMAND_TIMEOUT_MS);
    await vi.advanceTimersByTimeAsync(INSTALL_COMMAND_TIMEOUT_MS - 1000);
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
    const response = await act('install', { id: MOD_ID });
    expect(response.status).toBe(500);
    expect((await readError(response)).error).toBe('INTERNAL');
    expect(modCooldownOf(response)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });
});
