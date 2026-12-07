// Sola lettura sull'interfaccia GIANTS (T-16; P-12, P-04, D-36, D-76; 02-design.md §6.4).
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
import * as giantsWeb from '../server/sources/giants-web';
import {
  GIANTS_MAX_BYTES,
  GIANTS_TIMEOUT_MS,
  GiantsWebError,
  assertAllowedRequest,
  login,
  logsPage,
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

describe('modulo: solo login e pagina dei log', () => {
  it('esporta solo login, logsPage, il controllo puro, l’errore, i limiti di §6.4 e il cookie per giants-control', () => {
    expect(Object.keys(giantsWeb).sort()).toEqual([
      'GIANTS_MAX_BYTES',
      'GIANTS_TIMEOUT_MS',
      'GiantsWebError',
      'assertAllowedRequest',
      'login',
      'logsPage',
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

  it('ammette solo il login e la pagina dei log, esattamente come in §6.4', () => {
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
    ['pagina principale', { method: 'GET', url: at('/index.html?lang=en'), body: null }],
    ['feed', { method: 'GET', url: at('/feed/dedicated-server-stats.xml'), body: null }],
    ['percorso con ..', { method: 'GET', url: at('/logs.html/../index.html?lang=en'), body: null }],
    ['maiuscole', { method: 'GET', url: at('/LOGS.html?lang=en'), body: null }],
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
