// Nessun segreto esce dalle API (T-29; 02-design.md §6, §10; P-04; D-87).
// Ogni API, in ogni scenario (riuscito, non autenticato, config sbagliata, feed e GIANTS che falliscono in modo
// «cattivo»: errori, corpi e header che riportano indirizzo, codice, utente e password), viene serializzata per
// intero (stato, header, cookie, corpo) insieme a tutto ciò che scrive in console. Nessun valore segreto, né in
// chiaro né codificato in un indirizzo, deve comparire. Tutti i valori sono finti e gli indirizzi usano `.invalid`
// (RFC 2606): fetch e socket sono sempre finti, nessun contatto con il feed, il server di gioco o GIANTS (P-03).
import { EventEmitter } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import type { Socket } from 'node:net';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMMAND_COOLDOWN, MOD_COOLDOWN, cooldownCookie } from '../server/auth/cooldown';
import { SESSION_COOKIE_NAME, createSessionToken } from '../server/auth/session';
import { MODS_PAGE, removeMod, setActive, setOnline } from './support/mods-page';

// Stabile anche dopo `vi.resetModules()`: ogni scenario importa di nuovo gli handler, quindi parte senza stato
const { createConnection } = vi.hoisted(() => ({ createConnection: vi.fn() }));
vi.mock('node:net', () => ({ createConnection }));
// I comandi partono con `formFetch` (node:http, D-118): qui si manda al fetch finto, come le altre richieste
vi.mock('../server/sources/form-fetch', () => ({
  formFetch: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
}));

// --- Valori finti -------------------------------------------------------------------------------

/** Il «token finto» del feed: è il valore che non deve comparire mai. */
const FAKE_TOKEN = 'TOKEN-FINTO-7f3a9c21d4';
const GIANTS_COOKIE = 'cookie-segreto-di-giants-42';
const BASE_URL = 'http://giants.invalid:48731';
// Il `&` e il `=` della password diventano `%26` e `%3D` nell'indirizzo: si controllano anche le forme codificate
const ENV: Record<string, string> = {
  GIANTS_BASE_URL: BASE_URL,
  FEED_TOKEN: FAKE_TOKEN,
  GIANTS_WEB_USER: 'admin-finto-q8w2',
  GIANTS_WEB_PASSWORD: 'PwAdmin&Finta=5k9z',
  GAME_HOST: 'game.invalid',
  GAME_PORT: '48615',
  AUTH_USER: 'utente-finto-m3n7',
  AUTH_PASSWORD: 'PasswordSitoFinta-2c8v',
  SESSION_SECRET: 'segreto-di-firma-finto-0123456789abcdef',
  SERVER_TIMEZONE: 'Europe/Berlin',
  // I comandi del server funzionano solo in Production (D-112); non è un segreto
  VERCEL_ENV: 'production',
};

/** Ogni valore da non far comparire, con il nome che si legge nell'errore del test (mai il valore). */
const SECRETS: Readonly<Record<string, string>> = {
  FEED_TOKEN: FAKE_TOKEN,
  GIANTS_WEB_USER: ENV['GIANTS_WEB_USER'] ?? '',
  GIANTS_WEB_PASSWORD: ENV['GIANTS_WEB_PASSWORD'] ?? '',
  AUTH_USER: ENV['AUTH_USER'] ?? '',
  AUTH_PASSWORD: ENV['AUTH_PASSWORD'] ?? '',
  SESSION_SECRET: ENV['SESSION_SECRET'] ?? '',
  'cookie di GIANTS': GIANTS_COOKIE,
  'host di GIANTS': 'giants.invalid',
  'porta di GIANTS': ':48731',
  GAME_HOST: 'game.invalid',
  'porta di gioco': ':48615',
};

/**
 * I parametri degli indirizzi con le credenziali (feed e login GIANTS) non devono comparire con un valore.
 * `code=[nascosto]` va bene: è l'effetto voluto di `redact()`, che nasconde il valore e lascia la chiave.
 */
const CREDENTIAL_PARAMS: Readonly<Record<string, RegExp>> = {
  'parametro code': /\bcode=(?!\[nascosto\])[^\s&]/i,
  'parametro password': /\bpassword=(?!\[nascosto\])[^\s&]/i,
  'parametro username': /\busername=(?!\[nascosto\])[^\s&]/i,
};

/** Un testo con tutti i segreti, in chiaro e dentro un indirizzo: è ciò che un errore «cattivo» riporterebbe. */
const LEAK = [
  `${BASE_URL}/feed/dedicated-server-stats.xml?code=${FAKE_TOKEN}`,
  `${BASE_URL}/index.html?login=true&username=${encodeURIComponent(ENV['GIANTS_WEB_USER'] ?? '')}&password=${encodeURIComponent(ENV['GIANTS_WEB_PASSWORD'] ?? '')}`,
  `utente ${ENV['GIANTS_WEB_USER']} password ${ENV['GIANTS_WEB_PASSWORD']} sito ${ENV['AUTH_USER']} ${ENV['AUTH_PASSWORD']}`,
  `connect ECONNREFUSED ${ENV['GAME_HOST']}:${ENV['GAME_PORT']}`,
  `SessionID=${GIANTS_COOKIE} firma ${ENV['SESSION_SECRET']}`,
].join(' | ');

// --- Rilevatore ---------------------------------------------------------------------------------

/** Un valore può comparire così com'è o codificato in un indirizzo (`%20`, `+`, `%26`). */
function variants(value: string): string[] {
  return [value, encodeURIComponent(value), new URLSearchParams({ v: value }).toString().slice(2)];
}

/** I nomi dei segreti presenti nel testo, anche in forma codificata; `allowed` esclude quelli permessi. */
function findLeaks(text: string, allowed: readonly string[] = []): string[] {
  const values = Object.entries(SECRETS)
    .filter(([, value]) => variants(value).some((form) => text.includes(form)))
    .map(([name]) => name);
  const params = Object.entries(CREDENTIAL_PARAMS)
    .filter(([, pattern]) => pattern.test(text))
    .map(([name]) => name);
  return [...values, ...params].filter((name) => !allowed.includes(name));
}

describe('il rilevatore di segreti', () => {
  it('trova ogni segreto in chiaro, in un indirizzo o con i caratteri codificati', () => {
    for (const [name, value] of Object.entries(SECRETS)) {
      for (const form of variants(value)) expect(findLeaks(`xx ${form} yy`), name).toContain(name);
    }
  });

  it('trova un parametro con le credenziali solo se il valore non è nascosto', () => {
    expect(findLeaks('GET /x?code=abc&user=1')).toEqual(['parametro code']);
    expect(findLeaks('password=[nascosto] username=[nascosto] code=[nascosto]')).toEqual([]);
    expect(findLeaks('username=mario&password=x')).toEqual(
      ['parametro password', 'parametro username'].sort(),
    );
  });

  it('non trova nulla in un testo senza segreti e rispetta i valori permessi', () => {
    expect(findLeaks('Errore interno: riprova più tardi.')).toEqual([]);
    expect(findLeaks(`{"user":"${ENV['AUTH_USER']}"}`, ['AUTH_USER'])).toEqual([]);
    expect(findLeaks(`{"user":"${ENV['AUTH_USER']}"}`)).toEqual(['AUTH_USER']);
  });

  it('LEAK, il testo degli errori «cattivi», li contiene tutti', () => {
    expect(findLeaks(LEAK).sort()).toEqual(
      [...Object.keys(SECRETS), ...Object.keys(CREDENTIAL_PARAMS)].sort(),
    );
  });
});

// --- Le API e i loro scenari --------------------------------------------------------------------

type Endpoint =
  | 'login'
  | 'logout'
  | 'session'
  | 'status'
  | 'map'
  | 'mods'
  | 'analyze'
  | 'stop'
  | 'restart'
  | 'start'
  | 'startSettings'
  | 'modsInstalled'
  | 'modActivate'
  | 'modDeactivate'
  | 'modDelete';

const ROUTES: Readonly<Record<Endpoint, { file: string; method: 'GET' | 'POST'; path: string }>> = {
  login: { file: 'api/login.ts', method: 'POST', path: '/api/login' },
  logout: { file: 'api/logout.ts', method: 'POST', path: '/api/logout' },
  session: { file: 'api/session.ts', method: 'GET', path: '/api/session' },
  status: { file: 'api/status.ts', method: 'GET', path: '/api/status' },
  map: { file: 'api/map.ts', method: 'GET', path: '/api/map' },
  mods: { file: 'api/mods.ts', method: 'GET', path: '/api/mods' },
  analyze: { file: 'api/log/analyze.ts', method: 'POST', path: '/api/log/analyze' },
  stop: { file: 'api/server/stop.ts', method: 'POST', path: '/api/server/stop' },
  restart: { file: 'api/server/restart.ts', method: 'POST', path: '/api/server/restart' },
  start: { file: 'api/server/start.ts', method: 'POST', path: '/api/server/start' },
  startSettings: {
    file: 'api/server/start-settings.ts',
    method: 'GET',
    path: '/api/server/start-settings',
  },
  // Le quattro rotte della gestione mod stanno in un solo file (D-119)
  modsInstalled: { file: 'api/mods/[action].ts', method: 'GET', path: '/api/mods/installed' },
  modActivate: { file: 'api/mods/[action].ts', method: 'POST', path: '/api/mods/activate' },
  modDeactivate: { file: 'api/mods/[action].ts', method: 'POST', path: '/api/mods/deactivate' },
  modDelete: { file: 'api/mods/[action].ts', method: 'POST', path: '/api/mods/delete' },
};

type Handler = (request: Request) => Response | Promise<Response>;

// Import dinamici con percorso scritto per esteso: così Vite li vede e `resetModules` li azzera
async function loadHandler(endpoint: Endpoint): Promise<Handler> {
  switch (endpoint) {
    case 'login':
      return (await import('../api/login')).POST;
    case 'logout':
      return (await import('../api/logout')).POST;
    case 'session':
      return (await import('../api/session')).GET;
    case 'status':
      return (await import('../api/status')).GET;
    case 'map':
      return (await import('../api/map')).GET;
    case 'mods':
      return (await import('../api/mods')).GET;
    case 'analyze':
      return (await import('../api/log/analyze')).POST;
    case 'stop':
      return (await import('../api/server/stop')).POST;
    case 'restart':
      return (await import('../api/server/restart')).POST;
    case 'start':
      return (await import('../api/server/start')).POST;
    case 'startSettings':
      return (await import('../api/server/start-settings')).GET;
    case 'modsInstalled':
      return (await import('../api/mods/[action]')).GET;
    case 'modActivate':
    case 'modDeactivate':
    case 'modDelete':
      return (await import('../api/mods/[action]')).POST;
  }
}

const fixtures = fileURLToPath(new URL('./fixtures', import.meta.url));
const FEED_XML = readFileSync(`${fixtures}/feed-acceso.xml`);
const LOGS_PAGE = readFileSync(`${fixtures}/logs-page.html`);
const SAVEGAME_XML = readFileSync(`${fixtures}/careerSavegame.xml`);
// Pagina iniziale dell'interfaccia GIANTS a partita ferma (con il modulo di avvio) e in corso (T-50)
const HOME_STOPPED = readFileSync(`${fixtures}/game-page-stopped.html`);
const HOME_RUNNING = readFileSync(`${fixtures}/game-page-running.html`);
// Nome e password della partita stanno nel form della pagina e Avvia li rimanda a GIANTS: nel sito non devono
// finire in nessuna risposta né in nessun log (valori finti, quelli del fixture)
const PAGE_SECRETS = {
  GAME_NAME_DELLA_PAGINA: 'Partita di prova',
  ADMIN_PASSWORD_DELLA_PAGINA: 'finta-admin-1',
  GAME_PASSWORD_DELLA_PAGINA: 'finta-gioco-2',
};
// Il feed vero a partita ferma (11/12, V-1): nessun attributo, otto slot vuoti e nessuna mod
const FEED_NO_GAME = readFileSync(`${fixtures}/feed-fermo.xml`, 'utf8');
// Immagine minima che inizia con la firma di un JPG (FF D8 FF): il resto non conta per il proxy
const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9,
]);

/** Risposta finta dell'interfaccia GIANTS; riceve la richiesta per poter reagire all'annullamento. */
type Reply = (init: RequestInit | undefined) => Response | Promise<Response>;

const ok =
  (body: BodyInit): Reply =>
  () =>
    new Response(body);

// Le risposte «cattive»: portano i segreti nel messaggio, nel corpo, negli header e nei reindirizzamenti
const networkFailure: Reply = () => {
  throw new TypeError(`fetch failed: ${LEAK}`, {
    cause: Object.assign(new Error(LEAK), { code: 'ECONNREFUSED' }),
  });
};
const httpError =
  (status: number): Reply =>
  () =>
    new Response(LEAK, { status, headers: { 'x-debug': LEAK } });
const redirect: Reply = () =>
  new Response(LEAK, {
    status: 302,
    headers: [
      ['Location', `http://altro.invalid/x?code=${FAKE_TOKEN}`],
      ['Set-Cookie', `SessionID=${GIANTS_COOKIE}; Path=/`],
    ],
  });
const garbage: Reply = () => new Response(`<html><body>${LEAK}</body></html>`);
const tooLarge: Reply = () =>
  new Response(LEAK, { headers: { 'Content-Length': String(100 * 1024 * 1024) } });
const loginPageWithCredentials: Reply = () =>
  new Response(
    `<html><body><form><input type="text" name="username" value="${ENV['GIANTS_WEB_USER']}">` +
      `<input type="password" name="password" value="${ENV['GIANTS_WEB_PASSWORD']}"></form>${LEAK}</body></html>`,
  );
/** Non risponde mai: finisce solo quando l'handler annulla la richiesta per timeout, con un errore «cattivo». */
const hangs: Reply = (init) =>
  new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new Error(LEAK)));
  });

const loginOk: Reply = () =>
  new Response(null, {
    status: 302,
    headers: [
      ['Location', '/index.html'],
      ['Set-Cookie', `SessionID=${GIANTS_COOKIE}; Path=/`],
    ],
  });

const commandOk: Reply = () => new Response('<html><body>ok</body></html>');

/** Una pagina (o una risposta «cattiva») per ogni lettura, nell'ordine; finite resta l'ultima. */
function homeSequence(pages: readonly (BodyInit | Reply)[]): Reply {
  let reads = 0;
  return (init) => {
    const page = pages[Math.min(reads++, pages.length - 1)] ?? '';
    return typeof page === 'function' ? page(init) : new Response(page);
  };
}

type PingBehavior = 'connect' | 'refuse' | 'unknown-error';

interface World {
  feed?: Reply;
  savegame?: Reply;
  map?: Reply;
  login?: Reply;
  /** Pagina iniziale (GET `/index.html?lang=en`, dopo il login): il modulo letto da Avvia (T-50). */
  home?: Reply;
  /** Le pagine iniziali una dopo l'altra, l'ultima ripetuta: prima e dopo il comando (D-117). Con `home` vale `home`. */
  homes?: readonly (BodyInit | Reply)[];
  /** Risposta al comando (POST `/index.html` o `/mods.html`, T-49, T-51). */
  command?: Reply;
  /** Le pagine Mod una dopo l'altra, l'ultima ripetuta: prima e dopo l'azione (T-51). Con `mods` vale `mods`. */
  modsPages?: readonly (BodyInit | Reply)[];
  /** Risposta alla pagina Mod (GET `/mods.html?lang=en`, dopo il login). */
  mods?: Reply;
  logs?: Reply;
  ping?: PingBehavior;
}

const originalFetch = globalThis.fetch;

/** fetch finto: smista per percorso come l'interfaccia vera e rifiuta qualunque altro host o percorso. */
function stubFetch(world: World): void {
  const replies: Record<string, Reply> = {
    '/feed/dedicated-server-stats.xml': world.feed ?? ok(FEED_XML),
    '/feed/dedicated-server-savegame.html': world.savegame ?? ok(SAVEGAME_XML),
    '/feed/dedicated-server-stats-map.jpg': world.map ?? ok(JPEG),
    '/index.html': world.login ?? loginOk,
    '/logs.html': world.logs ?? ok(LOGS_PAGE),
  };
  const commandReply = world.command ?? commandOk;
  const homeReply = world.home ?? homeSequence(world.homes ?? [HOME_STOPPED]);
  const modsReply = world.mods ?? homeSequence(world.modsPages ?? [MODS_PAGE]);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      // Sullo stesso percorso: il login (GET con `login=true`), la pagina iniziale (GET) e il
      // comando (POST) (§6.4, §6.5)
      const isIndex = url.pathname === '/index.html';
      const isModsPage = url.pathname === '/mods.html';
      const isCommand = (isIndex || isModsPage) && init?.method === 'POST';
      const isHome = isIndex && init?.method !== 'POST' && !url.searchParams.has('login');
      const reply =
        url.origin !== BASE_URL
          ? undefined
          : isCommand
            ? commandReply
            : isHome
              ? homeReply
              : isModsPage
                ? modsReply
                : replies[url.pathname];
      if (reply === undefined)
        throw new Error(`Richiesta non prevista: ${url.origin}${url.pathname}`);
      return reply(init);
    }),
  );
}

class FakeSocket extends EventEmitter {
  destroyed = false;
  destroy(): void {
    this.destroyed = true;
  }
}

/** Il socket del ping si connette oppure fallisce con un errore di rete che riporta host e porta. */
function stubPing(behavior: PingBehavior): void {
  createConnection.mockReset();
  createConnection.mockImplementation(() => {
    const socket = new FakeSocket();
    queueMicrotask(() => {
      if (behavior === 'connect') socket.emit('connect');
      if (behavior === 'refuse') {
        socket.emit('error', Object.assign(new Error(LEAK), { code: 'ECONNREFUSED' }));
      }
      if (behavior === 'unknown-error') socket.emit('error', new Error(LEAK));
    });
    return socket as unknown as Socket;
  });
}

interface Scenario {
  name: string;
  endpoint: Endpoint;
  /** Stato HTTP atteso dell'ultima risposta: conferma che lo scenario passa dal ramo voluto. */
  status: number;
  world?: World;
  /** Variabili d'ambiente diverse dalle base; `undefined` la toglie. */
  env?: Record<string, string | undefined>;
  /** Valori in più da non far comparire (per esempio un valore non valido della config). */
  extraSecrets?: Record<string, string>;
  /** Senza sessione valida (default: con sessione, tranne login e logout). */
  signedOut?: boolean;
  cookies?: string[];
  /** Header `Origin` dei comandi: di default quello del sito; `null` lo toglie. */
  origin?: string | null;
  body?: string;
  /** Quante volte si chiama l'handler di seguito (per il limite dei login); tutte le risposte si controllano. */
  repeat?: number;
  /** Timer di timeout e ritardo del login finti: si fanno avanzare finché l'handler risponde. */
  fakeTime?: boolean;
  /** Segreti che quella risposta può contenere per contratto (solo `AUTH_USER` in /api/session, D-88). */
  allow?: string[];
  ping?: PingBehavior;
  /** Un errore imprevisto nel codice del sito: la funzione indicata lancia un'eccezione piena di segreti. */
  crash?: { module: string; name: string };
}

const goodLogin = JSON.stringify({ username: ENV['AUTH_USER'], password: ENV['AUTH_PASSWORD'] });
const badLogin = JSON.stringify({ username: ENV['AUTH_USER'], password: 'password-sbagliata-1' });
const sessionToken = createSessionToken(ENV['AUTH_USER'] ?? '', ENV['SESSION_SECRET'] ?? '');
const cooldownCookieValue = cooldownCookie(ENV['SESSION_SECRET'] ?? '').split(';')[0] ?? '';
const commandCooldownValue =
  cooldownCookie(ENV['SESSION_SECRET'] ?? '', Date.now(), COMMAND_COOLDOWN).split(';')[0] ?? '';
const modCooldownValue =
  cooldownCookie(ENV['SESSION_SECRET'] ?? '', Date.now(), MOD_COOLDOWN).split(';')[0] ?? '';

/** Aggiunge ai segnali di fuga i valori finti del form di avvio (nome e password della partita). */
const withPageSecrets = (scenarios: Scenario[]): Scenario[] =>
  scenarios.map((scenario) => ({ ...scenario, extraSecrets: PAGE_SECRETS }));

const SCENARIOS: readonly Scenario[] = [
  // POST /api/login
  { name: 'login riuscito', endpoint: 'login', status: 204, body: goodLogin },
  {
    name: 'login con password sbagliata',
    endpoint: 'login',
    status: 401,
    body: badLogin,
    fakeTime: true,
  },
  {
    name: 'login con utente sbagliato',
    endpoint: 'login',
    status: 401,
    body: JSON.stringify({ username: 'altro-utente', password: ENV['AUTH_PASSWORD'] }),
    fakeTime: true,
  },
  {
    name: 'login con un corpo che non è JSON',
    endpoint: 'login',
    status: 401,
    body: LEAK,
    fakeTime: true,
  },
  {
    name: 'login bloccato dopo troppi tentativi',
    endpoint: 'login',
    status: 429,
    body: badLogin,
    repeat: 6,
    fakeTime: true,
  },
  {
    name: 'login con una password del sito troppo corta (config non valida)',
    endpoint: 'login',
    status: 500,
    body: goodLogin,
    env: { AUTH_PASSWORD: 'k3Zq9' },
    extraSecrets: { 'password troppo corta': 'k3Zq9' },
  },
  {
    name: 'login senza FEED_TOKEN (config mancante)',
    endpoint: 'login',
    status: 500,
    body: goodLogin,
    env: { FEED_TOKEN: undefined },
  },
  {
    name: 'login con un indirizzo GIANTS che contiene credenziali (config non valida)',
    endpoint: 'login',
    status: 500,
    body: goodLogin,
    env: {
      GIANTS_BASE_URL: `http://url-user-zz81:url-pass-y4w6@giants.invalid:48731/p?code=${FAKE_TOKEN}`,
    },
    extraSecrets: {
      'utente nell’indirizzo': 'url-user-zz81',
      'password nell’indirizzo': 'url-pass-y4w6',
    },
  },
  // POST /api/logout
  { name: 'logout', endpoint: 'logout', status: 204 },
  {
    name: 'logout senza nessuna variabile d’ambiente',
    endpoint: 'logout',
    status: 204,
    env: Object.fromEntries(Object.keys(ENV).map((name) => [name, undefined])),
  },
  // GET /api/session
  { name: 'sessione senza cookie', endpoint: 'session', status: 401, signedOut: true },
  { name: 'sessione valida', endpoint: 'session', status: 200, allow: ['AUTH_USER'] },
  {
    name: 'sessione con cookie alterato',
    endpoint: 'session',
    status: 401,
    signedOut: true,
    cookies: [`${SESSION_COOKIE_NAME}=${sessionToken.slice(0, -2)}xx`],
  },
  {
    name: 'sessione con SESSION_SECRET mancante',
    endpoint: 'session',
    status: 500,
    env: { SESSION_SECRET: undefined },
  },
  // GET /api/status
  { name: 'status non autenticato', endpoint: 'status', status: 401, signedOut: true },
  { name: 'status riuscito', endpoint: 'status', status: 200 },
  {
    name: 'status con il ping che rifiuta (errore con host e porta)',
    endpoint: 'status',
    status: 200,
    ping: 'refuse',
  },
  {
    name: 'status con il ping che fallisce senza codice',
    endpoint: 'status',
    status: 200,
    ping: 'unknown-error',
  },
  {
    name: 'status con il feed non raggiungibile',
    endpoint: 'status',
    status: 200,
    world: { feed: networkFailure },
  },
  {
    name: 'status con il feed che risponde 500',
    endpoint: 'status',
    status: 502,
    world: { feed: httpError(500) },
  },
  {
    name: 'status con il feed che reindirizza',
    endpoint: 'status',
    status: 502,
    world: { feed: redirect },
  },
  {
    name: 'status con una risposta enorme',
    endpoint: 'status',
    status: 502,
    world: { feed: tooLarge },
  },
  {
    name: 'status con un feed che non è XML',
    endpoint: 'status',
    status: 500,
    world: { feed: garbage },
  },
  {
    name: 'status con il feed che non risponde (timeout)',
    endpoint: 'status',
    status: 200,
    world: { feed: hangs },
    ping: 'refuse',
    fakeTime: true,
  },
  {
    name: 'status con GAME_HOST non valido (config non valida)',
    endpoint: 'status',
    status: 500,
    env: { GAME_HOST: 'game.invalid:48615' },
  },
  // GET /api/mods
  { name: 'mods non autenticato', endpoint: 'mods', status: 401, signedOut: true },
  { name: 'mods riuscito', endpoint: 'mods', status: 200 },
  {
    name: 'mods con il feed non raggiungibile',
    endpoint: 'mods',
    status: 502,
    world: { feed: networkFailure },
  },
  {
    name: 'mods con il feed che risponde 500',
    endpoint: 'mods',
    status: 502,
    world: { feed: httpError(500) },
  },
  {
    name: 'mods con il feed che reindirizza',
    endpoint: 'mods',
    status: 502,
    world: { feed: redirect },
  },
  {
    name: 'mods con un feed che non è XML',
    endpoint: 'mods',
    status: 500,
    world: { feed: garbage },
  },
  // GET /api/map
  { name: 'mappa non autenticata', endpoint: 'map', status: 401, signedOut: true },
  { name: 'mappa riuscita', endpoint: 'map', status: 200 },
  {
    name: 'mappa con il server non raggiungibile',
    endpoint: 'map',
    status: 502,
    world: { map: networkFailure },
  },
  {
    name: 'mappa con il server che risponde 500',
    endpoint: 'map',
    status: 502,
    world: { map: httpError(500) },
  },
  { name: 'mappa con un reindirizzamento', endpoint: 'map', status: 502, world: { map: redirect } },
  {
    name: 'mappa con una pagina al posto dell’immagine',
    endpoint: 'map',
    status: 502,
    world: { map: garbage },
  },
  // POST /api/log/analyze
  { name: 'analisi non autenticata', endpoint: 'analyze', status: 401, signedOut: true },
  { name: 'analisi riuscita', endpoint: 'analyze', status: 200 },
  {
    name: 'analisi durante l’attesa dopo l’ultima analisi',
    endpoint: 'analyze',
    status: 429,
    cookies: [cooldownCookieValue],
  },
  {
    name: 'analisi con il login rifiutato (401)',
    endpoint: 'analyze',
    status: 502,
    world: { login: httpError(401) },
  },
  {
    name: 'analisi con la pagina di accesso al posto dei log',
    endpoint: 'analyze',
    status: 502,
    world: { logs: loginPageWithCredentials },
  },
  {
    name: 'analisi con GIANTS non raggiungibile',
    endpoint: 'analyze',
    status: 502,
    world: { login: networkFailure },
  },
  {
    name: 'analisi con la pagina dei log non raggiungibile',
    endpoint: 'analyze',
    status: 502,
    world: { logs: networkFailure },
  },
  {
    name: 'analisi con un reindirizzamento al login',
    endpoint: 'analyze',
    status: 502,
    world: { login: redirect },
  },
  {
    name: 'analisi con la pagina dei log che reindirizza',
    endpoint: 'analyze',
    status: 502,
    world: { logs: redirect },
  },
  {
    name: 'analisi con la pagina dei log che risponde 500',
    endpoint: 'analyze',
    status: 502,
    world: { logs: httpError(500) },
  },
  {
    name: 'analisi con una pagina dei log inattesa',
    endpoint: 'analyze',
    status: 502,
    world: { logs: garbage },
  },
  {
    name: 'analisi con una risposta enorme',
    endpoint: 'analyze',
    status: 502,
    world: { logs: tooLarge },
  },
  {
    name: 'analisi con il salvataggio non raggiungibile (l’analisi esce lo stesso)',
    endpoint: 'analyze',
    status: 200,
    world: { savegame: networkFailure },
  },
  {
    name: 'analisi con un salvataggio che non è XML',
    endpoint: 'analyze',
    status: 200,
    world: { savegame: garbage },
  },
  {
    name: 'analisi con GIANTS che non risponde (timeout)',
    endpoint: 'analyze',
    status: 504,
    world: { login: hangs, savegame: hangs },
    fakeTime: true,
  },
  {
    name: 'analisi con GIANTS_WEB_PASSWORD mancante (config mancante)',
    endpoint: 'analyze',
    status: 500,
    env: { GIANTS_WEB_PASSWORD: undefined },
  },
  // POST /api/server/stop e /api/server/restart (T-49): gli stessi scenari per tutti e due
  ...(['stop', 'restart'] as const).flatMap((endpoint): Scenario[] => {
    const what = ROUTES[endpoint].path;
    // Prima del comando la pagina GIANTS mostra Stop e Restart; dopo Ferma mostra Start (D-117)
    const homes = endpoint === 'stop' ? [HOME_RUNNING, HOME_STOPPED] : [HOME_RUNNING];
    const scenarios: Scenario[] = [
      { name: `${what} non autenticato`, endpoint, status: 401, signedOut: true },
      { name: `${what} riuscito`, endpoint, status: 204 },
      {
        name: `${what} con un Origin di un altro sito`,
        endpoint,
        status: 403,
        origin: 'https://altro.invalid',
      },
      { name: `${what} senza Origin`, endpoint, status: 403, origin: null },
      {
        name: `${what} in Preview (comandi disattivati)`,
        endpoint,
        status: 403,
        env: { VERCEL_ENV: 'preview' },
      },
      {
        name: `${what} durante l’attesa dopo l’ultimo comando`,
        endpoint,
        status: 429,
        cookies: [commandCooldownValue],
      },
      {
        name: `${what} con la partita ferma`,
        endpoint,
        status: 409,
        world: { feed: ok(FEED_NO_GAME) },
      },
      {
        name: `${what} con il feed non raggiungibile (stato Irraggiungibile)`,
        endpoint,
        status: 409,
        world: { feed: networkFailure },
      },
      {
        name: `${what} con il feed che risponde 500`,
        endpoint,
        status: 502,
        world: { feed: httpError(500) },
      },
      {
        name: `${what} con il feed che reindirizza`,
        endpoint,
        status: 502,
        world: { feed: redirect },
      },
      {
        name: `${what} con un feed che non è XML`,
        endpoint,
        status: 500,
        world: { feed: garbage },
      },
      {
        name: `${what} con il login GIANTS rifiutato (401)`,
        endpoint,
        status: 502,
        world: { login: httpError(401) },
      },
      {
        name: `${what} con GIANTS non raggiungibile al login`,
        endpoint,
        status: 502,
        world: { login: networkFailure },
      },
      {
        name: `${what} con il comando che dà un errore di rete`,
        endpoint,
        status: 502,
        world: { command: networkFailure },
      },
      {
        name: `${what} con il comando che risponde 500`,
        endpoint,
        status: 502,
        world: { command: httpError(500) },
      },
      {
        name: `${what} con il comando che reindirizza altrove`,
        endpoint,
        status: 502,
        world: { command: redirect },
      },
      {
        name: `${what} con la pagina di accesso al posto della risposta`,
        endpoint,
        status: 502,
        world: { command: loginPageWithCredentials },
      },
      {
        name: `${what} con GIANTS che non risponde al comando (timeout)`,
        endpoint,
        status: 504,
        world: { command: hangs },
        fakeTime: true,
      },
      {
        name: `${what} con GIANTS_WEB_PASSWORD mancante (config mancante)`,
        endpoint,
        status: 500,
        env: { GIANTS_WEB_PASSWORD: undefined },
      },
      {
        name: `errore imprevisto in ${what}`,
        endpoint,
        status: 500,
        crash: { module: '../server/auth/require-session', name: 'requireSession' },
      },
      {
        name: `errore imprevisto nella lettura del feed in ${what}`,
        endpoint,
        status: 500,
        crash: { module: '../core/feed/parse-feed', name: 'parseFeed' },
      },
      {
        name: `${what} con la pagina iniziale che dà un errore di rete`,
        endpoint,
        status: 502,
        world: { home: networkFailure },
      },
      {
        name: `${what} con la pagina iniziale che dice partita già ferma`,
        endpoint,
        status: 409,
        world: { home: ok(HOME_STOPPED) },
      },
      {
        name: `${what} con la pagina di accesso al posto della pagina iniziale`,
        endpoint,
        status: 502,
        world: { home: loginPageWithCredentials },
      },
    ];
    // Ferma verifica l'esito sulla pagina: se non cambia, GIANTS ha risposto ma non ha eseguito
    if (endpoint === 'stop') {
      scenarios.push(
        {
          name: `${what} con GIANTS che risponde ma non ferma la partita`,
          endpoint,
          status: 502,
          world: { homes: [HOME_RUNNING] },
          fakeTime: true,
        },
        {
          name: `${what} con la pagina illeggibile dopo il comando`,
          endpoint,
          status: 502,
          world: { homes: [HOME_RUNNING, httpError(500)] },
          fakeTime: true,
        },
      );
    }
    return scenarios.map((scenario) => ({ ...scenario, world: { homes, ...scenario.world } }));
  }),
  // POST /api/server/start (T-50): con il feed a partita ferma, poi login, pagina iniziale e comando
  ...((): Scenario[] => {
    const what = ROUTES.start.path;
    const endpoint = 'start';
    // Dopo Avvia la pagina GIANTS mostra Stop e Restart: la verifica (D-117) la legge così
    const stopped = (world: World = {}): World => ({
      feed: ok(FEED_NO_GAME),
      homes: [HOME_STOPPED, HOME_RUNNING],
      ...world,
    });
    return withPageSecrets([
      { name: `${what} non autenticato`, endpoint, status: 401, signedOut: true, world: stopped() },
      { name: `${what} riuscito`, endpoint, status: 204, world: stopped() },
      {
        name: `${what} con un Origin di un altro sito`,
        endpoint,
        status: 403,
        origin: 'https://altro.invalid',
        world: stopped(),
      },
      { name: `${what} senza Origin`, endpoint, status: 403, origin: null, world: stopped() },
      {
        name: `${what} in Preview (comandi disattivati)`,
        endpoint,
        status: 403,
        env: { VERCEL_ENV: 'preview' },
        world: stopped(),
      },
      {
        name: `${what} durante l’attesa dopo l’ultimo comando`,
        endpoint,
        status: 429,
        cookies: [commandCooldownValue],
        world: stopped(),
      },
      { name: `${what} con la partita già in corso`, endpoint, status: 409, world: {} },
      {
        name: `${what} con il feed non raggiungibile (stato Irraggiungibile)`,
        endpoint,
        status: 409,
        world: { feed: networkFailure },
      },
      {
        name: `${what} con il feed che risponde 500`,
        endpoint,
        status: 502,
        world: { feed: httpError(500) },
      },
      {
        name: `${what} con il feed che reindirizza`,
        endpoint,
        status: 502,
        world: { feed: redirect },
      },
      {
        name: `${what} con un feed che non è XML`,
        endpoint,
        status: 500,
        world: { feed: garbage },
      },
      {
        name: `${what} con il login GIANTS rifiutato (401)`,
        endpoint,
        status: 502,
        world: stopped({ login: httpError(401) }),
      },
      {
        name: `${what} con GIANTS non raggiungibile al login`,
        endpoint,
        status: 502,
        world: stopped({ login: networkFailure }),
      },
      {
        name: `${what} con GIANTS che risponde ma non avvia la partita`,
        endpoint,
        status: 502,
        world: stopped({ homes: [HOME_STOPPED] }),
        fakeTime: true,
      },
      {
        name: `${what} con la pagina illeggibile dopo il comando`,
        endpoint,
        status: 502,
        world: stopped({ homes: [HOME_STOPPED, httpError(500)] }),
        fakeTime: true,
      },
      {
        name: `${what} con la pagina iniziale che dà un errore di rete`,
        endpoint,
        status: 502,
        world: stopped({ home: networkFailure }),
      },
      {
        name: `${what} con la pagina iniziale che risponde 500`,
        endpoint,
        status: 502,
        world: stopped({ home: httpError(500) }),
      },
      {
        name: `${what} con la pagina iniziale che reindirizza altrove`,
        endpoint,
        status: 502,
        world: stopped({ home: redirect }),
      },
      {
        name: `${what} con una pagina iniziale senza il modulo di avvio`,
        endpoint,
        status: 502,
        world: stopped({ home: garbage }),
      },
      {
        name: `${what} con la pagina di accesso al posto della pagina iniziale`,
        endpoint,
        status: 502,
        world: stopped({ home: loginPageWithCredentials }),
      },
      {
        name: `${what} con la pagina iniziale troppo grande`,
        endpoint,
        status: 502,
        world: stopped({ home: tooLarge }),
      },
      {
        name: `${what} con la pagina iniziale che dice partita in corso`,
        endpoint,
        status: 409,
        world: stopped({ home: ok(HOME_RUNNING) }),
      },
      {
        name: `${what} con GIANTS che non risponde alla pagina iniziale (timeout)`,
        endpoint,
        status: 504,
        world: stopped({ home: hangs }),
        fakeTime: true,
      },
      {
        name: `${what} con il comando che dà un errore di rete`,
        endpoint,
        status: 502,
        world: stopped({ command: networkFailure }),
      },
      {
        name: `${what} con il comando che risponde 500`,
        endpoint,
        status: 502,
        world: stopped({ command: httpError(500) }),
      },
      {
        name: `${what} con il comando che reindirizza altrove`,
        endpoint,
        status: 502,
        world: stopped({ command: redirect }),
      },
      {
        name: `${what} con la pagina di accesso al posto della risposta`,
        endpoint,
        status: 502,
        world: stopped({ command: loginPageWithCredentials }),
      },
      {
        name: `${what} con GIANTS che non risponde al comando (timeout)`,
        endpoint,
        status: 504,
        world: stopped({ command: hangs }),
        fakeTime: true,
      },
      {
        name: `${what} con GIANTS_WEB_PASSWORD mancante (config mancante)`,
        endpoint,
        status: 500,
        env: { GIANTS_WEB_PASSWORD: undefined },
        world: stopped(),
      },
      {
        name: `errore imprevisto in ${what}`,
        endpoint,
        status: 500,
        world: stopped(),
        crash: { module: '../server/auth/require-session', name: 'requireSession' },
      },
      {
        name: `errore imprevisto nell’analisi della pagina iniziale in ${what}`,
        endpoint,
        // Dentro lo scambio con GIANTS ogni errore diventa un errore GIANTS: risposta 502 generica
        status: 502,
        world: stopped(),
        crash: { module: '../core/giants/parse-home-page', name: 'parseHomePage' },
      },
    ]);
  })(),
  // GET /api/server/start-settings (T-50): login e pagina iniziale, senza Origin né attesa
  ...((): Scenario[] => {
    const what = ROUTES.startSettings.path;
    const endpoint = 'startSettings';
    return withPageSecrets([
      { name: `${what} non autenticato`, endpoint, status: 401, signedOut: true },
      { name: `${what} riuscito`, endpoint, status: 200 },
      {
        name: `${what} in Preview (comandi disattivati)`,
        endpoint,
        status: 403,
        env: { VERCEL_ENV: 'preview' },
      },
      {
        name: `${what} con la partita già in corso`,
        endpoint,
        status: 409,
        world: { home: ok(HOME_RUNNING) },
      },
      {
        name: `${what} con il login GIANTS rifiutato (401)`,
        endpoint,
        status: 502,
        world: { login: httpError(401) },
      },
      {
        name: `${what} con GIANTS non raggiungibile al login`,
        endpoint,
        status: 502,
        world: { login: networkFailure },
      },
      {
        name: `${what} con la pagina iniziale che dà un errore di rete`,
        endpoint,
        status: 502,
        world: { home: networkFailure },
      },
      {
        name: `${what} con la pagina iniziale che risponde 500`,
        endpoint,
        status: 502,
        world: { home: httpError(500) },
      },
      {
        name: `${what} con la pagina iniziale che reindirizza altrove`,
        endpoint,
        status: 502,
        world: { home: redirect },
      },
      {
        name: `${what} con una pagina iniziale senza il modulo di avvio`,
        endpoint,
        status: 502,
        world: { home: garbage },
      },
      {
        name: `${what} con la pagina di accesso al posto della pagina iniziale`,
        endpoint,
        status: 502,
        world: { home: loginPageWithCredentials },
      },
      {
        name: `${what} con GIANTS che non risponde alla pagina iniziale (timeout)`,
        endpoint,
        status: 504,
        world: { home: hangs },
        fakeTime: true,
      },
      {
        name: `${what} con GIANTS_WEB_PASSWORD mancante (config mancante)`,
        endpoint,
        status: 500,
        env: { GIANTS_WEB_PASSWORD: undefined },
      },
      {
        name: `errore imprevisto in ${what}`,
        endpoint,
        status: 500,
        crash: { module: '../server/auth/require-session', name: 'requireSession' },
      },
    ]);
  })(),
  // GET /api/mods/installed (T-51): login, pagina Mod e salvataggio, senza Origin né attesa
  ...((): Scenario[] => {
    const what = ROUTES.modsInstalled.path;
    const endpoint = 'modsInstalled';
    return [
      { name: `${what} non autenticato`, endpoint, status: 401, signedOut: true },
      { name: `${what} riuscito`, endpoint, status: 200 },
      {
        name: `${what} in Preview (comandi disattivati)`,
        endpoint,
        status: 403,
        env: { VERCEL_ENV: 'preview' },
      },
      {
        name: `${what} con il login GIANTS rifiutato (401)`,
        endpoint,
        status: 502,
        world: { login: httpError(401) },
      },
      {
        name: `${what} con GIANTS non raggiungibile al login`,
        endpoint,
        status: 502,
        world: { login: networkFailure },
      },
      {
        name: `${what} con la pagina Mod che dà un errore di rete`,
        endpoint,
        status: 502,
        world: { mods: networkFailure },
      },
      {
        name: `${what} con la pagina Mod che risponde 500`,
        endpoint,
        status: 502,
        world: { mods: httpError(500) },
      },
      {
        name: `${what} con la pagina Mod che reindirizza altrove`,
        endpoint,
        status: 502,
        world: { mods: redirect },
      },
      {
        name: `${what} con una pagina Mod troppo grande`,
        endpoint,
        status: 502,
        world: { mods: tooLarge },
      },
      {
        name: `${what} con una pagina Mod che non è quella attesa`,
        endpoint,
        status: 502,
        world: { mods: garbage },
      },
      {
        name: `${what} con la pagina di accesso al posto della pagina Mod`,
        endpoint,
        status: 502,
        world: { mods: loginPageWithCredentials },
      },
      {
        name: `${what} con GIANTS che non risponde alla pagina Mod (timeout)`,
        endpoint,
        status: 504,
        world: { mods: hangs },
        fakeTime: true,
      },
      {
        name: `${what} con il salvataggio non raggiungibile (l’elenco esce lo stesso)`,
        endpoint,
        status: 200,
        world: { savegame: networkFailure },
      },
      {
        name: `${what} con un salvataggio che non è XML`,
        endpoint,
        status: 200,
        world: { savegame: garbage },
      },
      {
        name: `${what} con GIANTS_WEB_PASSWORD mancante (config mancante)`,
        endpoint,
        status: 500,
        env: { GIANTS_WEB_PASSWORD: undefined },
      },
      {
        name: `errore imprevisto in ${what}`,
        endpoint,
        status: 500,
        crash: { module: '../server/auth/require-session', name: 'requireSession' },
      },
      {
        name: `errore imprevisto nella lettura della pagina Mod in ${what}`,
        endpoint,
        // Dentro lo scambio con GIANTS ogni errore diventa un errore GIANTS: risposta 502 generica
        status: 502,
        crash: { module: '../core/giants/parse-mods-page', name: 'parseModsPage' },
      },
    ];
  })(),
  // POST /api/mods/activate|deactivate|delete (T-51): feed fermo, login, pagina Mod, comando, rilettura
  ...(['modActivate', 'modDeactivate', 'modDelete'] as const).flatMap((endpoint): Scenario[] => {
    const what = ROUTES[endpoint].path;
    // Un corpo e le pagine prima e dopo che la pagina del fixture accetta: Silver non è attiva, House sì
    const [body, after] =
      endpoint === 'modActivate'
        ? [
            JSON.stringify({ files: ['FS25_ExampleSilver.zip'] }),
            setActive(MODS_PAGE, 'FS25_ExampleSilver.zip', true),
          ]
        : endpoint === 'modDeactivate'
          ? [
              JSON.stringify({ files: ['FS25_ExampleHouse.zip'] }),
              setActive(MODS_PAGE, 'FS25_ExampleHouse.zip', false),
            ]
          : [
              JSON.stringify({ file: 'FS25_ExampleSilver.zip' }),
              removeMod(MODS_PAGE, 'FS25_ExampleSilver.zip'),
            ];
    const base = (world: World = {}): World => ({
      feed: ok(FEED_NO_GAME),
      modsPages: [MODS_PAGE, after],
      ...world,
    });
    const scenario = (
      name: string,
      status: number,
      extra: Partial<Scenario> = {},
      world?: World,
    ): Scenario => ({
      name: `${what} ${name}`,
      endpoint,
      status,
      body,
      world: base(world),
      ...extra,
    });
    return [
      scenario('non autenticato', 401, { signedOut: true }),
      scenario('riuscito', 200, { fakeTime: true }),
      scenario('con un Origin di un altro sito', 403, { origin: 'https://altro.invalid' }),
      scenario('senza Origin', 403, { origin: null }),
      scenario('in Preview (comandi disattivati)', 403, { env: { VERCEL_ENV: 'preview' } }),
      scenario('durante l’attesa dopo l’ultima azione sulle mod', 429, {
        cookies: [modCooldownValue],
      }),
      scenario('con un corpo che non è JSON', 400, { body: 'files=1' }),
      scenario('con un nome di file non valido', 400, {
        body: JSON.stringify(
          endpoint === 'modDelete' ? { file: '../x.zip' } : { files: ['../x.zip'] },
        ),
      }),
      scenario('con la partita in gioco', 409, {}, { feed: ok(FEED_XML) }),
      scenario(
        'con il feed non raggiungibile (stato Irraggiungibile)',
        409,
        {},
        { feed: networkFailure },
      ),
      scenario('con il feed che risponde 500', 502, {}, { feed: httpError(500) }),
      scenario('con il feed che reindirizza', 502, {}, { feed: redirect }),
      scenario('con un feed che non è XML', 500, {}, { feed: garbage }),
      scenario('con il login GIANTS rifiutato (401)', 502, {}, { login: httpError(401) }),
      scenario('con GIANTS non raggiungibile al login', 502, {}, { login: networkFailure }),
      scenario(
        'con la pagina Mod che dà un errore di rete',
        502,
        {},
        { modsPages: [networkFailure] },
      ),
      scenario('con la pagina Mod che risponde 500', 502, {}, { modsPages: [httpError(500)] }),
      scenario('con la pagina Mod che reindirizza altrove', 502, {}, { modsPages: [redirect] }),
      scenario('con una pagina Mod che non è quella attesa', 502, {}, { modsPages: [garbage] }),
      scenario(
        'con la pagina di accesso al posto della pagina Mod',
        502,
        {},
        { modsPages: [loginPageWithCredentials] },
      ),
      scenario(
        'con la pagina Mod che dice partita accesa',
        409,
        {},
        { modsPages: [setOnline(MODS_PAGE)] },
      ),
      scenario(
        'con una mod che non c’è più',
        409,
        {},
        {
          modsPages: [
            removeMod(removeMod(MODS_PAGE, 'FS25_ExampleSilver.zip'), 'FS25_ExampleHouse.zip'),
          ],
        },
      ),
      scenario(
        'con GIANTS che non risponde alla pagina Mod (timeout)',
        504,
        { fakeTime: true },
        { modsPages: [hangs] },
      ),
      scenario('con il comando che dà un errore di rete', 502, {}, { command: networkFailure }),
      scenario('con il comando che risponde 500', 502, {}, { command: httpError(500) }),
      scenario('con il comando che reindirizza altrove', 502, {}, { command: redirect }),
      scenario(
        'con la pagina di accesso al posto della risposta',
        502,
        {},
        { command: loginPageWithCredentials },
      ),
      scenario(
        'con GIANTS che non risponde al comando (timeout)',
        504,
        { fakeTime: true },
        { command: hangs },
      ),
      // La verifica sulla pagina: se non cambia, GIANTS ha risposto ma non ha eseguito (D-117)
      scenario(
        'con GIANTS che risponde ma non esegue',
        502,
        { fakeTime: true },
        { modsPages: [MODS_PAGE] },
      ),
      scenario(
        'con la pagina illeggibile dopo il comando',
        502,
        { fakeTime: true },
        {
          modsPages: [MODS_PAGE, httpError(500)],
        },
      ),
      scenario('con GIANTS_WEB_PASSWORD mancante (config mancante)', 500, {
        env: { GIANTS_WEB_PASSWORD: undefined },
      }),
      scenario('con un errore imprevisto', 500, {
        crash: { module: '../server/auth/require-session', name: 'requireSession' },
      }),
      scenario('con un errore imprevisto nella lettura del feed', 500, {
        crash: { module: '../core/feed/parse-feed', name: 'parseFeed' },
      }),
      scenario('con un errore imprevisto nella lettura della pagina Mod', 502, {
        crash: { module: '../core/giants/parse-mods-page', name: 'parseModsPage' },
      }),
    ];
  }),
  // Errori imprevisti: l'eccezione ha un messaggio pieno di segreti, la risposta resta generica (§4.4)
  ...(['session', 'status', 'mods', 'map', 'analyze'] as const).map((endpoint): Scenario => ({
    name: `errore imprevisto in ${ROUTES[endpoint].path}`,
    endpoint,
    status: 500,
    crash: { module: '../server/auth/require-session', name: 'requireSession' },
  })),
  {
    name: 'errore imprevisto in /api/login',
    endpoint: 'login',
    status: 500,
    body: goodLogin,
    crash: { module: '../server/auth/session', name: 'createSessionToken' },
  },
  {
    name: 'errore imprevisto nell’analisi del log',
    endpoint: 'analyze',
    status: 500,
    crash: { module: '../core/log/analyze', name: 'analyzeLog' },
  },
  {
    name: 'errore imprevisto nella lettura del feed',
    endpoint: 'status',
    status: 500,
    crash: { module: '../core/feed/parse-feed', name: 'parseFeed' },
  },
];

// --- Esecuzione ---------------------------------------------------------------------------------

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const;

// Il vero setTimeout, preso prima che i timer finti lo sostituiscano: serve a dare tempo alle letture asincrone
const realSetTimeout = globalThis.setTimeout;
const realPause = (ms: number): Promise<void> =>
  new Promise((resolve) => realSetTimeout(resolve, ms));

/** Con i timer finti fa passare il tempo finché la promessa si risolve (ritardo del login, timeout). */
async function settle<T>(pending: Promise<T>): Promise<T> {
  let result: { value: T } | undefined;
  let failure: unknown;
  pending.then(
    (value) => (result = { value }),
    (error: unknown) => (failure = error),
  );
  for (let i = 0; i < 300 && result === undefined && failure === undefined; i++) {
    await vi.advanceTimersByTimeAsync(1000);
    await realPause(2);
  }
  if (failure !== undefined) throw failure;
  if (result === undefined) throw new Error('L’handler non ha risposto.');
  return result.value;
}

let nextClient = 1;
const mockedModules: string[] = [];

/** Sostituisce una funzione esportata con una che lancia un errore pieno di segreti. */
function mockCrash({ module, name }: { module: string; name: string }): void {
  mockedModules.push(module);
  vi.doMock(module, async (importOriginal: () => Promise<Record<string, unknown>>) => ({
    ...(await importOriginal()),
    [name]: () => {
      throw new Error(LEAK);
    },
  }));
}

function buildRequest(scenario: Scenario, client: string): Request {
  const route = ROUTES[scenario.endpoint];
  const headers = new Headers({ 'x-forwarded-for': client });
  const cookies = [...(scenario.cookies ?? [])];
  const needsSession = scenario.endpoint !== 'login' && scenario.endpoint !== 'logout';
  if (needsSession && !scenario.signedOut)
    cookies.unshift(`${SESSION_COOKIE_NAME}=${sessionToken}`);
  if (cookies.length > 0) headers.set('cookie', cookies.join('; '));
  if (scenario.body !== undefined) headers.set('content-type', 'application/json');
  // I comandi controllano `Origin` (D-112): il browser lo manda su ogni POST del sito
  const origin = scenario.origin === undefined ? 'https://sito.example' : scenario.origin;
  const isCommand = [
    'stop',
    'restart',
    'start',
    'modActivate',
    'modDeactivate',
    'modDelete',
  ].includes(scenario.endpoint);
  if (origin !== null && isCommand) {
    headers.set('origin', origin);
  }
  return new Request(`https://sito.example${route.path}`, {
    method: route.method,
    headers,
    body: scenario.body,
  });
}

/** Stato, header (cookie compresi) e corpo della risposta, in un solo testo. */
async function serialize(response: Response): Promise<string> {
  const lines = [`HTTP ${String(response.status)} ${response.statusText}`];
  response.headers.forEach((value, name) => lines.push(`${name}: ${value}`));
  for (const cookie of response.headers.getSetCookie()) lines.push(`set-cookie: ${cookie}`);
  // latin1: un corpo binario (la mappa) non fa errori, e i segreti sono tutti ASCII
  lines.push('', Buffer.from(await response.arrayBuffer()).toString('latin1'));
  return lines.join('\n');
}

interface Outcome {
  texts: string[];
  lastStatus: number;
  logs: string;
}

async function runScenario(scenario: Scenario): Promise<Outcome> {
  for (const [name, value] of Object.entries({ ...ENV, ...scenario.env })) vi.stubEnv(name, value);
  stubFetch(scenario.world ?? {});
  stubPing(scenario.ping ?? 'connect');
  const consoleCalls = CONSOLE_METHODS.map((method) =>
    vi.spyOn(console, method).mockImplementation(() => undefined),
  );
  vi.resetModules();
  if (scenario.crash) mockCrash(scenario.crash);
  if (scenario.fakeTime) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

  const handler = await loadHandler(scenario.endpoint);
  const client = `203.0.113.${String(nextClient++)}`;
  const texts: string[] = [];
  let lastStatus = 0;
  for (let i = 0; i < (scenario.repeat ?? 1); i++) {
    const pending = Promise.resolve(handler(buildRequest(scenario, client)));
    const response = await (scenario.fakeTime ? settle(pending) : pending);
    lastStatus = response.status;
    texts.push(await serialize(response));
  }
  const logs = consoleCalls
    .flatMap((spy) => spy.mock.calls)
    .map((args) => inspect(args, { depth: 8, breakLength: Infinity }))
    .join('\n');
  return { texts, lastStatus, logs };
}

beforeEach(() => {
  vi.unstubAllEnvs();
});

afterEach(() => {
  for (const module of mockedModules.splice(0)) vi.doUnmock(module);
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  globalThis.fetch = originalFetch;
});

describe('nessuna API lascia uscire un segreto, né nelle risposte né nei log', () => {
  it.each(SCENARIOS.map((scenario) => [scenario.name, scenario] as const))(
    '%s',
    async (_name, scenario) => {
      const outcome = await runScenario(scenario);
      // Prima di cercare i segreti: lo scenario deve aver percorso il ramo che dice il suo nome
      expect(outcome.lastStatus).toBe(scenario.status);
      const extra = Object.entries(scenario.extraSecrets ?? {});
      for (const text of [...outcome.texts, outcome.logs]) {
        expect(findLeaks(text, scenario.allow)).toEqual([]);
        for (const [name, value] of extra) {
          expect(
            variants(value).some((form) => text.includes(form)),
            name,
          ).toBe(false);
        }
      }
    },
  );
});

describe('copertura degli scenari', () => {
  // File AppleDouble `._*` dell'SSD (D-72): non sono API
  const apiFiles = readdirSync(new URL('../api/', import.meta.url), {
    recursive: true,
    encoding: 'utf8',
  })
    .filter((file) => file.endsWith('.ts') && !basename(file).startsWith('._'))
    .map((file) => `api/${file}`)
    .sort();

  it('ogni file di api/ è nella tabella delle API: una API nuova senza scenari fa fallire il test', () => {
    // Più rotte possono stare nello stesso file (le mod, D-119)
    expect(apiFiles).toEqual([...new Set(Object.values(ROUTES).map((route) => route.file))].sort());
  });

  it('ogni API ha almeno uno scenario riuscito e uno non riuscito', () => {
    for (const endpoint of Object.keys(ROUTES) as Endpoint[]) {
      const statuses = SCENARIOS.filter((scenario) => scenario.endpoint === endpoint).map(
        (s) => s.status,
      );
      expect(
        statuses.some((status) => status < 300),
        `${endpoint}: nessuno scenario riuscito`,
      ).toBe(true);
      if (endpoint !== 'logout') {
        expect(
          statuses.some((status) => status >= 400),
          `${endpoint}: nessun errore`,
        ).toBe(true);
      }
    }
  });

  it('i percorsi di ROUTES sono quelli dei file', () => {
    for (const route of Object.values(ROUTES)) {
      // `[action]` è il pezzo finale dell'indirizzo
      const last = route.path.split('/').at(-1) ?? '';
      expect(`/${route.file.replace(/\.ts$/, '').replace('[action]', last)}`).toBe(route.path);
    }
  });
});
