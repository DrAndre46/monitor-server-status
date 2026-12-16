// Sola lettura sull'interfaccia GIANTS (T-16, T-50; P-12, P-04, D-36, D-76; 02-design.md §6.4).
// Il fetch è sempre finto: nessun test contatta il server di gioco (P-03). Valori tutti inventati.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
  type MockInstance,
} from 'vitest';
import { parseLogPage } from '../core/log/parse-log-page';
import { MODS_PAGE, setOnline } from './support/mods-page';
import { withCatalog } from './support/modhub-catalog';
import * as giantsWeb from '../server/sources/giants-web';
import {
  GIANTS_MAX_BYTES,
  GIANTS_TIMEOUT_MS,
  GiantsWebError,
  assertAllowedRequest,
  GIANTS_MODS_MAX_BYTES,
  GIANTS_MODS_TIMEOUT_MS,
  homePage,
  login,
  logsPage,
  modHubPage,
  modsPage,
  type GiantsWebErrorReason,
  type OutgoingRequest,
} from '../server/sources/giants-web';

const BASE = 'http://giants.example.test:8080';
const CONFIG = {
  giantsBaseUrl: BASE,
  giantsWebUser: 'admin-finto',
  // Con caratteri speciali: devono arrivare intatti nell'indirizzo del login e non comparire altrove
  giantsWebPassword: 'Password-Finta&=?#1',
};
const COOKIE_VALUE = 'cookie-segreto-42';
const SECRETS = [
  'admin-finto',
  'Password-Finta',
  encodeURIComponent(CONFIG.giantsWebPassword),
  'giants.example.test',
  '8080',
  COOKIE_VALUE,
];

const root = fileURLToPath(new URL('..', import.meta.url));
// Pagina ricostruita in T-03, non copiata dal server (vedi il commento in testa al file)
const LOGS_PAGE = readFileSync(join(root, 'tests/fixtures/logs-page.html'));
// Pagina iniziale a partita ferma (form di avvio) e in corso (Stop e Restart), T-50
const HOME_STOPPED = readFileSync(join(root, 'tests/fixtures/game-page-stopped.html'));
const HOME_RUNNING = readFileSync(join(root, 'tests/fixtures/game-page-running.html'));
// Pagina di accesso finta: quella vera non è mai stata vista (V-11); conta solo il campo password
const LOGIN_PAGE =
  '<html><body><form method="post" action="index.html"><input type="text" name="username">' +
  '<input type="password" name="password"><input type="submit" name="login" value="Login">' +
  '</form></body></html>';

type FetchImpl = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

type FetchMock = Mock<typeof fetch>;

const fakeFetch = (impl: FetchImpl): FetchMock => vi.fn<typeof fetch>(impl);

/** Risposta al login: rimando sullo stesso host con il cookie di sessione. */
function loginResponse(headers: [string, string][] = []): Response {
  return new Response(null, {
    status: 302,
    headers: [
      ['Location', '/index.html'],
      ['Set-Cookie', `SessionID=${COOKIE_VALUE}; Path=/; HttpOnly`],
      ...headers,
    ],
  });
}

/** fetch che non risponde mai: si sblocca solo quando il segnale viene annullato. */
function hangingFetch() {
  return fakeFetch(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      }),
  );
}

interface SentRequest {
  method: string;
  url: URL;
  body: URLSearchParams | null;
  headers: Headers;
  init: RequestInit | undefined;
}

/** La richiesta che il client ha davvero passato a fetch, chiamata numero `index`. */
function sent(fetchMock: FetchMock, index = 0): SentRequest {
  const [input, init] = fetchMock.mock.calls[index] ?? [];
  const body = init?.body ?? null;
  if (body !== null && !(body instanceof URLSearchParams)) throw new Error('corpo inatteso');
  return {
    method: init?.method ?? 'GET',
    url: new URL(String(input)),
    body,
    headers: new Headers(init?.headers),
    init,
  };
}

/** Ogni richiesta arrivata a fetch è una della lista chiusa (§6.4). */
function expectOnlyAllowed(fetchMock: FetchMock): void {
  fetchMock.mock.calls.forEach((_call, index) => {
    const { method, url, body } = sent(fetchMock, index);
    expect(() => assertAllowedRequest({ method, url, body }, BASE)).not.toThrow();
  });
}

async function giantsError(promise: Promise<unknown>): Promise<GiantsWebError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof GiantsWebError) return error;
    throw error;
  }
  throw new Error('doveva lanciare GiantsWebError');
}

/** Nessun segreto in nessuna forma dell'errore: messaggio, stack, proprietà e `cause` (P-04). */
function expectNoSecrets(error: GiantsWebError): void {
  const forms = [
    error.message,
    error.stack ?? '',
    inspect(error, { depth: 5 }),
    JSON.stringify(error),
  ];
  for (const form of forms) for (const secret of SECRETS) expect(form).not.toContain(secret);
  expect(error.cause).toBeUndefined();
}

async function expectGiantsError(
  promise: Promise<unknown>,
  reason: GiantsWebErrorReason,
): Promise<GiantsWebError> {
  const error = await giantsError(promise);
  expect(error.reason).toBe(reason);
  expectNoSecrets(error);
  return error;
}

async function newSession() {
  return login(CONFIG, { fetch: fakeFetch(async () => loginResponse()) });
}

// Il client non scrive log: se lo facesse, potrebbe scriverci un segreto (P-04)
const consoleSpies: MockInstance[] = [];
beforeEach(() => {
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    consoleSpies.push(vi.spyOn(console, method).mockImplementation(() => undefined));
  }
});

afterEach(() => {
  for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  consoleSpies.length = 0;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('modulo: solo login, pagina dei log, pagina iniziale e pagina Mod', () => {
  it('esporta solo login, logsPage, homePage, modsPage, modHubPage, il controllo puro, l’errore, i limiti di §6.4 e il cookie per giants-control', () => {
    expect(Object.keys(giantsWeb).sort()).toEqual([
      'GIANTS_MAX_BYTES',
      'GIANTS_MODS_MAX_BYTES',
      'GIANTS_MODS_TIMEOUT_MS',
      'GIANTS_TIMEOUT_MS',
      'GiantsWebError',
      'assertAllowedRequest',
      'homePage',
      'login',
      'logsPage',
      'modHubPage',
      'modsPage',
      'sessionCookieHeader',
    ]);
    expect(GIANTS_TIMEOUT_MS).toBe(8000);
    expect(GIANTS_MAX_BYTES).toBe(8 * 1024 * 1024);
  });

  it('il codice di produzione non contiene delete_log', () => {
    const files = ['api', 'server', 'core', 'shared', 'src'].flatMap((dir) =>
      listFiles(join(root, dir)),
    );
    expect(files.some((file) => file.endsWith(join('server', 'sources', 'giants-web.ts')))).toBe(
      true,
    );
    const found = files.filter((file) => /delete_log/i.test(readFileSync(file, 'utf8')));
    expect(found).toEqual([]);
  });
});

/** Tutti i file sotto `dir`, senza i file AppleDouble `._*` del disco esterno (D-72). */
function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith('._')) return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

describe('assertAllowedRequest: la lista chiusa', () => {
  const at = (path: string, base = BASE) => new URL(path, base);
  const loginUrl = (query = 'login=true&username=u&password=p') => at(`/index.html?${query}`);
  // Le credenziali nel corpo: la vecchia ipotesi del POST, ora fuori dalla lista (D-78)
  const loginBody = () => new URLSearchParams({ username: 'u', password: 'p', login: 'true' });

  it('ammette solo il login, la pagina dei log e la pagina iniziale, esattamente come in §6.4', () => {
    expect(assertAllowedRequest({ method: 'GET', url: loginUrl(), body: null }, BASE)).toBe(
      'login',
    );
    // Credenziali qualunque, anche con caratteri speciali codificati
    expect(
      assertAllowedRequest(
        {
          method: 'GET',
          url: loginUrl('login=true&username=a%26b&password=c%3Dd%23e'),
          body: null,
        },
        BASE,
      ),
    ).toBe('login');
    expect(
      assertAllowedRequest({ method: 'GET', url: at('/logs.html?lang=en'), body: null }, BASE),
    ).toBe('logsPage');
    // Stesso metodo e percorso del login: li distinguono i parametri (T-50)
    expect(
      assertAllowedRequest({ method: 'GET', url: at('/index.html?lang=en'), body: null }, BASE),
    ).toBe('homePage');
    expect(
      assertAllowedRequest({ method: 'GET', url: at('/mods.html?lang=en'), body: null }, BASE),
    ).toBe('modsPage');
    // Stesso percorso della pagina Mod: con `category` e/o `page` numerici è il catalogo ModHub (T-52)
    expect(
      assertAllowedRequest(
        { method: 'GET', url: at('/mods.html?lang=en&category=3&page=2'), body: null },
        BASE,
      ),
    ).toBe('modHubPage');
    expect(
      assertAllowedRequest(
        { method: 'GET', url: at('/mods.html?lang=en&page=21'), body: null },
        BASE,
      ),
    ).toBe('modHubPage');
    expect(
      assertAllowedRequest(
        { method: 'GET', url: at('/mods.html?lang=en&category=14'), body: null },
        BASE,
      ),
    ).toBe('modHubPage');
  });

  const forbidden: [string, OutgoingRequest][] = [
    [
      'cancellazione di un log',
      { method: 'GET', url: at('/logs.html?lang=en&delete_log=a.txt'), body: null },
    ],
    ['solo delete_log', { method: 'GET', url: at('/logs.html?delete_log=a.txt'), body: null }],
    ['DELETE', { method: 'DELETE', url: at('/logs.html?lang=en'), body: null }],
    ['PUT', { method: 'PUT', url: at('/logs.html?lang=en'), body: null }],
    ['metodo minuscolo', { method: 'get', url: at('/logs.html?lang=en'), body: null }],
    ['pagina dei log senza lang', { method: 'GET', url: at('/logs.html'), body: null }],
    ['lingua diversa', { method: 'GET', url: at('/logs.html?lang=it'), body: null }],
    ['parametro ripetuto', { method: 'GET', url: at('/logs.html?lang=en&lang=en'), body: null }],
    [
      'scelta di un altro file',
      { method: 'GET', url: at('/logs.html?lang=en&log_file=a.txt'), body: null },
    ],
    ['lettura in diretta', { method: 'GET', url: at('/log.json.longpoll?offset=0'), body: null }],
    ['pagina iniziale senza lang', { method: 'GET', url: at('/index.html'), body: null }],
    [
      'pagina iniziale con un parametro in più',
      { method: 'GET', url: at('/index.html?lang=en&logout=true'), body: null },
    ],
    [
      'pagina iniziale con le credenziali',
      { method: 'GET', url: at('/index.html?lang=en&username=u&password=p'), body: null },
    ],
    [
      'pagina iniziale con un corpo',
      { method: 'GET', url: at('/index.html?lang=en'), body: loginBody() },
    ],
    [
      'pagina iniziale con POST',
      { method: 'POST', url: at('/index.html?lang=en'), body: loginBody() },
    ],
    ['feed', { method: 'GET', url: at('/feed/dedicated-server-stats.xml'), body: null }],
    [
      'percorso con ..',
      { method: 'GET', url: at('/logs.html/../server.html?lang=en'), body: null },
    ],
    ['maiuscole', { method: 'GET', url: at('/LOGS.html?lang=en'), body: null }],
    ['pagina Mod senza lang', { method: 'GET', url: at('/mods.html'), body: null }],
    [
      'pagina Mod con un parametro in più',
      { method: 'GET', url: at('/mods.html?lang=en&deleteactive=a.zip'), body: null },
    ],
    [
      'eliminazione di una mod con un POST',
      {
        method: 'POST',
        url: at('/mods.html?lang=en'),
        body: new URLSearchParams({ deleteactive: 'a.zip' }),
      },
    ],
    ['pagina di una mod', { method: 'GET', url: at('/mod.html?lang=en&mod_index=3'), body: null }],
    [
      'catalogo con una categoria che non è un numero',
      { method: 'GET', url: at('/mods.html?lang=en&category=abc'), body: null },
    ],
    [
      'catalogo con la categoria 0',
      { method: 'GET', url: at('/mods.html?lang=en&category=0'), body: null },
    ],
    [
      'catalogo con una categoria a tre cifre',
      { method: 'GET', url: at('/mods.html?lang=en&category=100'), body: null },
    ],
    [
      'catalogo con la pagina 0',
      { method: 'GET', url: at('/mods.html?lang=en&page=0'), body: null },
    ],
    [
      'catalogo con una pagina a cinque cifre',
      { method: 'GET', url: at('/mods.html?lang=en&page=10000'), body: null },
    ],
    [
      'catalogo con una pagina negativa',
      { method: 'GET', url: at('/mods.html?lang=en&page=-1'), body: null },
    ],
    [
      'catalogo con una pagina vuota',
      { method: 'GET', url: at('/mods.html?lang=en&page='), body: null },
    ],
    [
      'catalogo con la categoria ripetuta',
      { method: 'GET', url: at('/mods.html?lang=en&category=3&category=4'), body: null },
    ],
    [
      'catalogo con un parametro in più',
      {
        method: 'GET',
        url: at('/mods.html?lang=en&category=3&startmoddownload=366198'),
        body: null,
      },
    ],
    ['catalogo senza lang', { method: 'GET', url: at('/mods.html?category=3&page=2'), body: null }],
    [
      'catalogo con un corpo',
      { method: 'GET', url: at('/mods.html?lang=en&category=3'), body: loginBody() },
    ],
    ['catalogo con POST', { method: 'POST', url: at('/mods.html?lang=en&category=3'), body: null }],
    [
      'categoria e pagina sulla pagina dei log',
      { method: 'GET', url: at('/logs.html?lang=en&category=3&page=2'), body: null },
    ],
    [
      'parametri nel percorso',
      { method: 'GET', url: at('/logs.html%3Fdelete_log=a?lang=en'), body: null },
    ],
    [
      'corpo nella pagina dei log',
      { method: 'GET', url: at('/logs.html?lang=en'), body: loginBody() },
    ],
    [
      'altro host',
      {
        method: 'GET',
        url: at('/logs.html?lang=en', 'http://altro.example.test:8080'),
        body: null,
      },
    ],
    [
      'altra porta',
      {
        method: 'GET',
        url: at('/logs.html?lang=en', 'http://giants.example.test:8081'),
        body: null,
      },
    ],
    [
      'altro protocollo',
      {
        method: 'GET',
        url: at('/logs.html?lang=en', 'https://giants.example.test:8080'),
        body: null,
      },
    ],
    [
      'credenziali nell’indirizzo',
      {
        method: 'GET',
        url: at('/logs.html?lang=en', 'http://u:p@giants.example.test:8080'),
        body: null,
      },
    ],
    ['frammento', { method: 'GET', url: at('/logs.html?lang=en#x'), body: null }],
    [
      'login con POST e credenziali nel corpo',
      { method: 'POST', url: at('/index.html'), body: loginBody() },
    ],
    [
      'login con POST e credenziali nell’indirizzo',
      { method: 'POST', url: loginUrl(), body: null },
    ],
    ['login con anche un corpo', { method: 'GET', url: loginUrl(), body: loginBody() }],
    [
      'login con un altro valore di login',
      { method: 'GET', url: loginUrl('login=Login&username=u&password=p'), body: null },
    ],
    [
      'login con un parametro in più',
      {
        method: 'GET',
        url: loginUrl('login=true&username=u&password=p&delete_log=a.txt'),
        body: null,
      },
    ],
    ['login senza password', { method: 'GET', url: loginUrl('login=true&username=u'), body: null }],
    [
      'login senza login=true',
      { method: 'GET', url: loginUrl('username=u&password=p'), body: null },
    ],
    [
      'login con un parametro ripetuto',
      { method: 'GET', url: loginUrl('login=true&username=u&username=v&password=p'), body: null },
    ],
    [
      'login con login=true ripetuto',
      { method: 'GET', url: loginUrl('login=true&login=true&username=u&password=p'), body: null },
    ],
    ['login senza parametri', { method: 'GET', url: at('/index.html'), body: null }],
    [
      'POST alla pagina dei log',
      { method: 'POST', url: at('/logs.html?lang=en'), body: loginBody() },
    ],
  ];

  it.each(forbidden)('rifiuta: %s', (_label, request) => {
    let error: unknown;
    try {
      assertAllowedRequest(request, BASE);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(GiantsWebError);
    if (!(error instanceof GiantsWebError)) return;
    expect(error.reason).toBe('FORBIDDEN_REQUEST');
    expect(error.request).toBeNull();
    expectNoSecrets(error);
  });

  // loadConfig rifiuta già un indirizzo con credenziali: qui serve solo a ottenere da login e
  // logsPage una richiesta fuori lista e vedere che il controllo scatta prima di aprire la connessione
  it('login e logsPage controllano la richiesta prima di chiamare fetch', async () => {
    const badConfig = { ...CONFIG, giantsBaseUrl: 'http://u:p@giants.example.test:8080' };
    const fetch = fakeFetch(async () => loginResponse());
    await expectGiantsError(login(badConfig, { fetch }), 'FORBIDDEN_REQUEST');
    await expectGiantsError(
      logsPage(badConfig, await newSession(), { fetch }),
      'FORBIDDEN_REQUEST',
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('login', () => {
  it('invia solo GET /index.html con login=true, utente e password, come il link del pannello', async () => {
    const fetch = fakeFetch(async () => loginResponse());
    await login(CONFIG, { fetch });

    expect(fetch).toHaveBeenCalledTimes(1);
    const request = sent(fetch);
    expect(request.method).toBe('GET');
    expect(request.url.origin).toBe(BASE);
    expect(request.url.pathname).toBe('/index.html');
    // Stesso ordine del link (D-78); i caratteri speciali della password arrivano intatti
    expect([...request.url.searchParams]).toEqual([
      ['login', 'true'],
      ['username', CONFIG.giantsWebUser],
      ['password', CONFIG.giantsWebPassword],
    ]);
    expect(request.body).toBeNull();
    expect(request.headers.has('Cookie')).toBe(false);
    expect(request.init?.redirect).toBe('manual');
    expect(request.init?.signal).toBeInstanceOf(AbortSignal);
    expectOnlyAllowed(fetch);
  });

  it('prende il cookie da un rimando sullo stesso host, senza seguirlo', async () => {
    const fetch = fakeFetch(async () =>
      loginResponse([['Set-Cookie', 'lang=en; Domain=giants.example.test; Max-Age=3600']]),
    );
    const session = await login(CONFIG, { fetch });

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(session.cookies).toEqual([
      { name: 'SessionID', attributes: ['Path=/', 'HttpOnly'] },
      // Di Domain resta solo il nome: il valore è l'host (P-04)
      { name: 'lang', attributes: ['Domain', 'Max-Age=3600'] },
    ]);
  });

  it('accetta una risposta 200 senza cookie: la sessione forse è legata all’IP (V-11)', async () => {
    const session = await login(CONFIG, {
      fetch: fakeFetch(async () => new Response('<html></html>', { status: 200 })),
    });
    expect(session.cookies).toEqual([]);

    const fetch = fakeFetch(async () => new Response(LOGS_PAGE));
    await logsPage(CONFIG, session, { fetch });
    expect(sent(fetch).headers.has('Cookie')).toBe(false);
  });

  it('la sessione non mostra mai il valore del cookie', async () => {
    const session = await newSession();
    const forms = [
      inspect(session, { depth: 5, showHidden: true }),
      JSON.stringify(session),
      String(session),
    ];
    for (const form of forms) expect(form).not.toContain(COOKIE_VALUE);
  });

  it('un rimando verso un altro host è un errore, e non viene seguito', async () => {
    const fetch = fakeFetch(
      async () =>
        new Response(null, { status: 302, headers: { Location: 'http://altro.example.test/x' } }),
    );
    const error = await expectGiantsError(login(CONFIG, { fetch }), 'REDIRECT');
    expect(error.request).toBe('login');
    expect(error.status).toBe(302);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])('lo stato %i vuol dire accesso rifiutato', async (status) => {
    const fetch = fakeFetch(async () => new Response('no', { status }));
    const error = await expectGiantsError(login(CONFIG, { fetch }), 'LOGIN_FAILED');
    expect(error.status).toBe(status);
  });

  it('uno stato 500 è un errore HTTP', async () => {
    const fetch = fakeFetch(async () => new Response('errore', { status: 500 }));
    const error = await expectGiantsError(login(CONFIG, { fetch }), 'HTTP_STATUS');
    expect(error.status).toBe(500);
  });

  it('un errore di rete tiene solo il codice, non indirizzo né credenziali', async () => {
    // L'errore finto riporta l'indirizzo vero del login, che contiene la password (D-78)
    const fetch = fakeFetch(async (input) => {
      const cause = Object.assign(new Error(`connect ECONNREFUSED ${String(input)}`), {
        code: 'ECONNREFUSED',
      });
      throw new TypeError(`fetch failed ${String(input)}`, { cause });
    });
    const error = await expectGiantsError(login(CONFIG, { fetch }), 'NETWORK');
    expect(error.code).toBe('ECONNREFUSED');
  });

  it('si ferma dopo 8 s senza risposta', async () => {
    vi.useFakeTimers();
    const check = expectGiantsError(login(CONFIG, { fetch: hangingFetch() }), 'TIMEOUT');
    await vi.advanceTimersByTimeAsync(GIANTS_TIMEOUT_MS);
    await check;
  });
});

describe('logsPage', () => {
  it('invia solo GET /logs.html?lang=en con il cookie del login e nessuna credenziale', async () => {
    const session = await newSession();
    const fetch = fakeFetch(async () => new Response(LOGS_PAGE));
    await logsPage(CONFIG, session, { fetch });

    expect(fetch).toHaveBeenCalledTimes(1);
    const request = sent(fetch);
    expect(request.method).toBe('GET');
    expect(request.url.href).toBe(`${BASE}/logs.html?lang=en`);
    expect(request.body).toBeNull();
    expect(request.headers.get('Cookie')).toBe(`SessionID=${COOKIE_VALUE}`);
    expect(request.init?.redirect).toBe('manual');
    const everything = [request.url.href, ...[...request.headers].flat()].join(' ');
    expect(everything).not.toContain(CONFIG.giantsWebUser);
    expect(everything).not.toContain('Password-Finta');
    expectOnlyAllowed(fetch);
  });

  it('restituisce nome, logActive e dimensione del log più recente', async () => {
    const page = await logsPage(CONFIG, await newSession(), {
      fetch: fakeFetch(async () => new Response(LOGS_PAGE)),
    });
    const expected = parseLogPage(LOGS_PAGE.toString('utf8'));
    expect(page.logFile).toBe('log_2026-10-28_23-54-48.txt');
    expect(page.logActive).toBe(true);
    expect(page.text).toBe(expected.text);
    expect(page.sizeBytes).toBe(Buffer.byteLength(expected.text, 'utf8'));
    expect(page.sizeBytes).toBeGreaterThan(700_000);
  });

  it('la pagina di accesso al posto dei log vuol dire accesso rifiutato', async () => {
    const fetch = fakeFetch(async () => new Response(LOGIN_PAGE));
    const error = await expectGiantsError(
      logsPage(CONFIG, await newSession(), { fetch }),
      'LOGIN_FAILED',
    );
    expect(error.request).toBe('logsPage');
  });

  it('un’altra pagina è un formato inatteso', async () => {
    const fetch = fakeFetch(async () => new Response('<html><body>Status</body></html>'));
    await expectGiantsError(logsPage(CONFIG, await newSession(), { fetch }), 'UNEXPECTED_PAGE');
  });

  it.each([
    ['sullo stesso host, verso la cancellazione di un log', '/logs.html?delete_log=a.txt'],
    ['verso la pagina di accesso', '/index.html'],
    ['verso un altro host', 'http://altro.example.test/logs.html'],
  ])('non segue nessun rimando: %s', async (_label, location) => {
    const fetch = fakeFetch(
      async () => new Response(null, { status: 302, headers: { Location: location } }),
    );
    const error = await expectGiantsError(
      logsPage(CONFIG, await newSession(), { fetch }),
      'REDIRECT',
    );
    expect(error.status).toBe(302);
    expect(fetch).toHaveBeenCalledTimes(1);
    expectOnlyAllowed(fetch);
  });

  it('lo stato 401 vuol dire accesso rifiutato', async () => {
    const fetch = fakeFetch(async () => new Response('no', { status: 401 }));
    await expectGiantsError(logsPage(CONFIG, await newSession(), { fetch }), 'LOGIN_FAILED');
  });

  it('rifiuta una risposta dichiarata oltre 8 MB senza leggerla', async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({ cancel: () => void (cancelled = true) });
    const headers = { 'Content-Length': String(GIANTS_MAX_BYTES + 1) };
    const fetch = fakeFetch(async () => new Response(body, { headers }));
    await expectGiantsError(logsPage(CONFIG, await newSession(), { fetch }), 'TOO_LARGE');
    expect(cancelled).toBe(true);
  });

  it('si ferma appena i byte ricevuti superano 8 MB', async () => {
    const chunk = new Uint8Array(1024 * 1024);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk); // non finisce mai: deve fermarsi il client
      },
    });
    const fetch = fakeFetch(async () => new Response(body));
    await expectGiantsError(logsPage(CONFIG, await newSession(), { fetch }), 'TOO_LARGE');
  });

  it('si ferma dopo 8 s anche durante il download', async () => {
    const session = await newSession();
    vi.useFakeTimers();
    const fetch = fakeFetch(async (_input, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('<html>'));
          init?.signal?.addEventListener('abort', () => controller.error(init.signal?.reason));
        },
      });
      return new Response(body);
    });
    const check = expectGiantsError(logsPage(CONFIG, session, { fetch }), 'TIMEOUT');
    await vi.advanceTimersByTimeAsync(GIANTS_TIMEOUT_MS);
    await check;
  });
});

describe('homePage', () => {
  it('invia solo GET /index.html?lang=en con il cookie del login e nessuna credenziale', async () => {
    const session = await newSession();
    const fetch = fakeFetch(async () => new Response(HOME_STOPPED));
    await homePage(CONFIG, session, { fetch });

    expect(fetch).toHaveBeenCalledTimes(1);
    const request = sent(fetch);
    expect(request.method).toBe('GET');
    expect(request.url.href).toBe(`${BASE}/index.html?lang=en`);
    expect(request.body).toBeNull();
    expect(request.headers.get('Cookie')).toBe(`SessionID=${COOKIE_VALUE}`);
    expect(request.init?.redirect).toBe('manual');
    const everything = [request.url.href, ...[...request.headers].flat()].join(' ');
    expect(everything).not.toContain(CONFIG.giantsWebUser);
    expect(everything).not.toContain('Password-Finta');
    expectOnlyAllowed(fetch);
  });

  it('a partita ferma dà i campi del form di avvio', async () => {
    const page = await homePage(CONFIG, await newSession(), {
      fetch: fakeFetch(async () => new Response(HOME_STOPPED)),
    });
    expect(page.kind).toBe('STOPPED');
    if (page.kind !== 'STOPPED') return;
    expect(page.fields.map(([name]) => name)).toEqual([
      'game_name',
      'admin_password',
      'game_password',
      'savegame',
      'mp_language',
      'auto_save_interval',
      'stats_interval',
      'pause_game_if_empty',
    ]);
  });

  it('a partita in corso dà RUNNING', async () => {
    const page = await homePage(CONFIG, await newSession(), {
      fetch: fakeFetch(async () => new Response(HOME_RUNNING)),
    });
    expect(page).toEqual({ kind: 'RUNNING' });
  });

  it('legge solo l’inizio della pagina e chiude la connessione', async () => {
    const cancel = vi.fn();
    let sentBytes = 0;
    // Il form sta in testa; il resto della pagina (elenco delle mod) non serve e non si scarica tutto
    const head = new TextEncoder().encode(HOME_STOPPED.toString('utf8'));
    const filler = new TextEncoder().encode('<!-- mod -->'.repeat(2000));
    let first = true;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = first ? head : filler;
        first = false;
        sentBytes += chunk.byteLength;
        controller.enqueue(chunk);
      },
      cancel,
    });
    const page = await homePage(CONFIG, await newSession(), {
      fetch: fakeFetch(async () => new Response(body)),
    });
    expect(page.kind).toBe('STOPPED');
    expect(cancel).toHaveBeenCalled();
    // Molto meno dei 2 MB di una pagina vera
    expect(sentBytes).toBeLessThan(512 * 1024);
  });

  it('la pagina di accesso al posto della pagina iniziale vuol dire accesso rifiutato', async () => {
    const fetch = fakeFetch(async () => new Response(LOGIN_PAGE));
    const error = await expectGiantsError(
      homePage(CONFIG, await newSession(), { fetch }),
      'LOGIN_FAILED',
    );
    expect(error.request).toBe('homePage');
  });

  it('un’altra pagina è un formato inatteso', async () => {
    const fetch = fakeFetch(async () => new Response('<html><body>Status</body></html>'));
    await expectGiantsError(homePage(CONFIG, await newSession(), { fetch }), 'UNEXPECTED_PAGE');
  });

  it('un form di avvio con un campo sconosciuto dà UNEXPECTED_FORM, con il nome e senza il valore', async () => {
    const html = HOME_STOPPED.toString('utf8').replace(
      '<input class="button button-form-submit" type="submit" name="save_settings" value="Save">',
      '<input type="text" name="game_name" value="Nome-Segreto-9">' +
        '<input type="submit" name="start_server" value="Start">',
    );
    const error = await expectGiantsError(
      homePage(CONFIG, await newSession(), { fetch: fakeFetch(async () => new Response(html)) }),
      'UNEXPECTED_FORM',
    );
    expect(error.message).toContain('game_name');
    expect(error.message).not.toContain('Nome-Segreto-9');
  });

  it.each([
    ['sullo stesso host', '/index.html?lang=en'],
    ['verso un altro host', 'http://altro.example.test/index.html'],
  ])('non segue nessun rimando: %s', async (_label, location) => {
    const fetch = fakeFetch(
      async () => new Response(null, { status: 302, headers: { Location: location } }),
    );
    const error = await expectGiantsError(
      homePage(CONFIG, await newSession(), { fetch }),
      'REDIRECT',
    );
    expect(error.status).toBe(302);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])('lo stato %i vuol dire accesso rifiutato', async (status) => {
    const fetch = fakeFetch(async () => new Response('no', { status }));
    await expectGiantsError(homePage(CONFIG, await newSession(), { fetch }), 'LOGIN_FAILED');
  });

  it('con uno stato 500 dà HTTP_STATUS', async () => {
    const fetch = fakeFetch(async () => new Response('errore', { status: 500 }));
    await expectGiantsError(homePage(CONFIG, await newSession(), { fetch }), 'HTTP_STATUS');
  });

  it('si ferma dopo 8 s', async () => {
    const session = await newSession();
    vi.useFakeTimers();
    const check = expectGiantsError(
      homePage(CONFIG, session, { fetch: hangingFetch() }),
      'TIMEOUT',
    );
    await vi.advanceTimersByTimeAsync(GIANTS_TIMEOUT_MS);
    await check;
  });

  it('controlla la richiesta prima di chiamare fetch', async () => {
    const fetch = fakeFetch(async () => new Response(HOME_STOPPED));
    await expectGiantsError(
      homePage({ giantsBaseUrl: 'http://u:p@giants.example.test:8080' }, await newSession(), {
        fetch,
      }),
      'FORBIDDEN_REQUEST',
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('modsPage', () => {
  it('invia solo GET /mods.html?lang=en con il cookie del login e nessuna credenziale', async () => {
    const session = await newSession();
    const fetch = fakeFetch(async () => new Response(MODS_PAGE));
    await modsPage(CONFIG, session, { fetch });

    expect(fetch).toHaveBeenCalledTimes(1);
    const request = sent(fetch);
    expect(request.method).toBe('GET');
    expect(request.url.href).toBe(`${BASE}/mods.html?lang=en`);
    expect(request.body).toBeNull();
    expect(request.headers.get('Cookie')).toBe(`SessionID=${COOKIE_VALUE}`);
    expect(request.init?.redirect).toBe('manual');
    const everything = [request.url.href, ...[...request.headers].flat()].join(' ');
    expect(everything).not.toContain(CONFIG.giantsWebUser);
    expect(everything).not.toContain('Password-Finta');
    expectOnlyAllowed(fetch);
  });

  it('legge le mod della pagina', async () => {
    const page = await modsPage(CONFIG, await newSession(), {
      fetch: fakeFetch(async () => new Response(MODS_PAGE)),
    });
    expect(page.serverOnline).toBe(false);
    expect(page.mods).toHaveLength(5);
    expect(page.dlcCount).toBe(1);
  });

  it('legge tutta la pagina, che supera il limite di 8 MB dei log, ma non oltre il suo', async () => {
    // La pagina vera pesa quasi 5 MB: qui 9 MB di riempitivo dopo l'elenco devono passare
    const big = MODS_PAGE + 'x'.repeat(9 * 1024 * 1024);
    const page = await modsPage(CONFIG, await newSession(), {
      fetch: fakeFetch(async () => new Response(big)),
    });
    expect(page.mods).toHaveLength(5);
    expect(GIANTS_MODS_MAX_BYTES).toBeGreaterThan(GIANTS_MAX_BYTES);

    const tooBig = new Response(MODS_PAGE, {
      headers: { 'Content-Length': String(GIANTS_MODS_MAX_BYTES + 1) },
    });
    await expectGiantsError(
      modsPage(CONFIG, await newSession(), { fetch: fakeFetch(async () => tooBig) }),
      'TOO_LARGE',
    );
  });

  it('la pagina di accesso al posto della pagina Mod vuol dire accesso rifiutato', async () => {
    const error = await expectGiantsError(
      modsPage(CONFIG, await newSession(), {
        fetch: fakeFetch(async () => new Response(LOGIN_PAGE)),
      }),
      'LOGIN_FAILED',
    );
    expect(error.request).toBe('modsPage');
  });

  it('un’altra pagina è un formato inatteso', async () => {
    await expectGiantsError(
      modsPage(CONFIG, await newSession(), {
        fetch: fakeFetch(async () => new Response('<html><body>Status</body></html>')),
      }),
      'UNEXPECTED_PAGE',
    );
  });

  it.each([
    ['sullo stesso host', '/mods.html?lang=en'],
    ['verso un altro host', 'http://altro.example.test/mods.html'],
  ])('non segue nessun rimando: %s', async (_label, location) => {
    const fetch = fakeFetch(
      async () => new Response(null, { status: 302, headers: { Location: location } }),
    );
    await expectGiantsError(modsPage(CONFIG, await newSession(), { fetch }), 'REDIRECT');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])('lo stato %i vuol dire accesso rifiutato', async (status) => {
    const fetch = fakeFetch(async () => new Response('no', { status }));
    await expectGiantsError(modsPage(CONFIG, await newSession(), { fetch }), 'LOGIN_FAILED');
  });

  it('con uno stato 500 dà HTTP_STATUS', async () => {
    const fetch = fakeFetch(async () => new Response('errore', { status: 500 }));
    await expectGiantsError(modsPage(CONFIG, await newSession(), { fetch }), 'HTTP_STATUS');
  });

  it('ha più tempo delle altre letture: si ferma dopo 25 s e non prima', async () => {
    const session = await newSession();
    vi.useFakeTimers();
    const check = expectGiantsError(
      modsPage(CONFIG, session, { fetch: hangingFetch() }),
      'TIMEOUT',
    );
    expect(GIANTS_MODS_TIMEOUT_MS).toBe(25_000);
    let settled = false;
    void check.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(GIANTS_TIMEOUT_MS);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(GIANTS_MODS_TIMEOUT_MS - GIANTS_TIMEOUT_MS);
    await check;
  });

  it('controlla la richiesta prima di chiamare fetch', async () => {
    const fetch = fakeFetch(async () => new Response(MODS_PAGE));
    await expectGiantsError(
      modsPage({ giantsBaseUrl: 'http://u:p@giants.example.test:8080' }, await newSession(), {
        fetch,
      }),
      'FORBIDDEN_REQUEST',
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('modHubPage', () => {
  const catalogPage = () => withCatalog();

  it('senza parametri invia solo GET /mods.html?lang=en, come modsPage, e legge catalogo e mod', async () => {
    const fetch = fakeFetch(async () => new Response(catalogPage()));
    const page = await modHubPage(CONFIG, await newSession(), {}, { fetch });

    expect(fetch).toHaveBeenCalledTimes(1);
    const request = sent(fetch);
    expect(request.method).toBe('GET');
    expect(request.url.href).toBe(`${BASE}/mods.html?lang=en`);
    expect(request.body).toBeNull();
    expect(request.headers.get('Cookie')).toBe(`SessionID=${COOKIE_VALUE}`);
    expect(request.init?.redirect).toBe('manual');
    expect(page.mods.mods).toHaveLength(5);
    expect(page.catalog?.entries.map((entry) => entry.id)).toEqual(['366198', '372670', '378104']);
    expect(page.catalog?.total).toBe(5058);
    expectOnlyAllowed(fetch);
  });

  it('aggiunge category e page all’indirizzo, e solo quelli', async () => {
    const fetch = fakeFetch(async () => new Response(catalogPage()));
    await modHubPage(CONFIG, await newSession(), { category: 14, page: 3 }, { fetch });

    const request = sent(fetch);
    expect(request.url.pathname).toBe('/mods.html');
    expect([...request.url.searchParams]).toEqual([
      ['lang', 'en'],
      ['category', '14'],
      ['page', '3'],
    ]);
    expect(request.body).toBeNull();
    const everything = [request.url.href, ...[...request.headers].flat()].join(' ');
    expect(everything).not.toContain(CONFIG.giantsWebUser);
    expect(everything).not.toContain('Password-Finta');
    expectOnlyAllowed(fetch);
  });

  it('con un solo parametro manda solo quello', async () => {
    const fetch = fakeFetch(async () => new Response(catalogPage()));
    await modHubPage(CONFIG, await newSession(), { page: 2 }, { fetch });
    expect([...sent(fetch).url.searchParams]).toEqual([
      ['lang', 'en'],
      ['page', '2'],
    ]);
  });

  it.each([
    ['categoria 0', { category: 0 }],
    ['categoria negativa', { category: -1 }],
    ['categoria con la virgola', { category: 1.5 }],
    ['categoria a tre cifre', { category: 100 }],
    ['pagina 0', { page: 0 }],
    ['pagina a cinque cifre', { page: 10_000 }],
    ['pagina non finita', { page: Number.NaN }],
    ['pagina infinita', { page: Number.POSITIVE_INFINITY }],
  ])('%s non parte: FORBIDDEN_REQUEST e nessun fetch', async (_label, query) => {
    const fetch = fakeFetch(async () => new Response(catalogPage()));
    await expectGiantsError(
      modHubPage(CONFIG, await newSession(), query, { fetch }),
      'FORBIDDEN_REQUEST',
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('la pagina di accesso al posto della pagina Mod vuol dire accesso rifiutato', async () => {
    const error = await expectGiantsError(
      modHubPage(
        CONFIG,
        await newSession(),
        {},
        {
          fetch: fakeFetch(async () => new Response(LOGIN_PAGE)),
        },
      ),
      'LOGIN_FAILED',
    );
    expect(error.request).toBe('modHubPage');
  });

  it('una pagina senza catalogo a partita ferma è un formato inatteso, con il motivo (D-123)', async () => {
    const withoutCatalog = MODS_PAGE.slice(0, MODS_PAGE.indexOf('<h2 id="newMods">'));
    const error = await expectGiantsError(
      modHubPage(
        CONFIG,
        await newSession(),
        {},
        {
          fetch: fakeFetch(async () => new Response(withoutCatalog)),
        },
      ),
      'UNEXPECTED_PAGE',
    );
    expect(error.detail).toBe('manca il catalogo');
    expect(error.message).toContain('manca il catalogo');
  });

  it('una pagina senza catalogo a partita accesa dà le mod e catalogo nullo, senza errore (D-123)', async () => {
    const withoutCatalog = setOnline(MODS_PAGE.slice(0, MODS_PAGE.indexOf('<h2 id="newMods">')));
    const page = await modHubPage(
      CONFIG,
      await newSession(),
      {},
      { fetch: fakeFetch(async () => new Response(withoutCatalog)) },
    );
    expect(page.catalog).toBeNull();
    expect(page.gap).toBe('GAME_ONLINE');
    expect(page.mods.serverOnline).toBe(true);
    expect(page.mods.mods.length).toBeGreaterThan(0);
  });

  it('con «No new mods are available» al posto della lista dà le mod e catalogo nullo, motivo GIANTS_EMPTY (D-125)', async () => {
    const emptyNotice =
      '<h2 id="newMods">New Mods</h2><div>No new mods are available at the moment</div><script>var a = 1;</script>';
    const withoutList = MODS_PAGE.slice(0, MODS_PAGE.indexOf('<h2 id="newMods">')) + emptyNotice;
    for (const html of [withoutList, setOnline(withoutList)]) {
      const page = await modHubPage(
        CONFIG,
        await newSession(),
        {},
        { fetch: fakeFetch(async () => new Response(html)) },
      );
      expect(page.catalog).toBeNull();
      expect(page.gap).toBe('GIANTS_EMPTY');
      expect(page.mods.mods.length).toBeGreaterThan(0);
    }
  });

  it('a partita accesa un catalogo che c’è ma ha un’altra forma resta un formato inatteso', async () => {
    const broken = setOnline(catalogPage().replace(/<span>[^<]*of[^<]*<\/span>/, ''));
    const error = await expectGiantsError(
      modHubPage(
        CONFIG,
        await newSession(),
        {},
        { fetch: fakeFetch(async () => new Response(broken)) },
      ),
      'UNEXPECTED_PAGE',
    );
    expect(error.detail).toContain('posizione');
  });

  it('non segue nessun rimando', async () => {
    const fetch = fakeFetch(
      async () => new Response(null, { status: 302, headers: { Location: '/mods.html?lang=en' } }),
    );
    await expectGiantsError(modHubPage(CONFIG, await newSession(), {}, { fetch }), 'REDIRECT');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])('lo stato %i vuol dire accesso rifiutato', async (status) => {
    const fetch = fakeFetch(async () => new Response('no', { status }));
    await expectGiantsError(modHubPage(CONFIG, await newSession(), {}, { fetch }), 'LOGIN_FAILED');
  });

  it('ha gli stessi 25 s e lo stesso limite di modsPage', async () => {
    const big = catalogPage() + 'x'.repeat(9 * 1024 * 1024);
    const page = await modHubPage(
      CONFIG,
      await newSession(),
      {},
      {
        fetch: fakeFetch(async () => new Response(big)),
      },
    );
    expect(page.catalog?.entries).toHaveLength(3);

    const tooBig = new Response(catalogPage(), {
      headers: { 'Content-Length': String(GIANTS_MODS_MAX_BYTES + 1) },
    });
    await expectGiantsError(
      modHubPage(CONFIG, await newSession(), {}, { fetch: fakeFetch(async () => tooBig) }),
      'TOO_LARGE',
    );

    const session = await newSession();
    vi.useFakeTimers();
    const check = expectGiantsError(
      modHubPage(CONFIG, session, {}, { fetch: hangingFetch() }),
      'TIMEOUT',
    );
    let settled = false;
    void check.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(GIANTS_TIMEOUT_MS);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(GIANTS_MODS_TIMEOUT_MS - GIANTS_TIMEOUT_MS);
    await check;
  });

  it('controlla la richiesta prima di chiamare fetch', async () => {
    const fetch = fakeFetch(async () => new Response(catalogPage()));
    await expectGiantsError(
      modHubPage(
        { giantsBaseUrl: 'http://u:p@giants.example.test:8080' },
        await newSession(),
        {},
        { fetch },
      ),
      'FORBIDDEN_REQUEST',
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});
