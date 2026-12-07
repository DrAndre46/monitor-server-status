// Comandi di scrittura sull'interfaccia GIANTS (T-49; P-12, P-04, D-108, D-112; 02-design.md §6.5).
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
import * as giantsControl from '../server/sources/giants-control';
import {
  GiantsControlError,
  assertAllowedCommand,
  restartServer,
  stopServer,
  type GiantsControlErrorReason,
} from '../server/sources/giants-control';
import { GIANTS_TIMEOUT_MS, login, type OutgoingRequest } from '../server/sources/giants-web';

const BASE = 'http://giants.example.test:8080';
const CONFIG = {
  giantsBaseUrl: BASE,
  giantsWebUser: 'admin-finto',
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

// Pagina di accesso finta: conta solo il campo password (V-11, D-80)
const LOGIN_PAGE =
  '<html><body><form method="post" action="index.html"><input type="text" name="username">' +
  '<input type="password" name="password"></form></body></html>';
// Pagina della partita finta, con i due pulsanti del form «configuration» (campioni del 2026-12-04)
const GAME_PAGE =
  '<html><body><form name="configuration" action="index.html?lang=en" method="POST">' +
  '<input type="submit" name="stop_server" value="Stop">' +
  '<input type="submit" name="restart_server" value="Restart"></form></body></html>';

type FetchImpl = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
type FetchMock = Mock<typeof fetch>;

const fakeFetch = (impl: FetchImpl): FetchMock => vi.fn<typeof fetch>(impl);

/** Risposta al login: rimando sullo stesso host con il cookie di sessione. */
const loginResponse = (): Response =>
  new Response(null, {
    status: 302,
    headers: [
      ['Location', '/index.html'],
      ['Set-Cookie', `SessionID=${COOKIE_VALUE}; Path=/; HttpOnly`],
    ],
  });

async function newSession() {
  return login(CONFIG, { fetch: fakeFetch(async () => loginResponse()) });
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

async function controlError(promise: Promise<unknown>): Promise<GiantsControlError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof GiantsControlError) return error;
    throw error;
  }
  throw new Error('doveva lanciare GiantsControlError');
}

/** Nessun segreto in nessuna forma dell'errore: messaggio, stack, proprietà e `cause` (P-04). */
async function expectControlError(
  promise: Promise<unknown>,
  reason: GiantsControlErrorReason,
): Promise<GiantsControlError> {
  const error = await controlError(promise);
  expect(error.reason).toBe(reason);
  const forms = [
    error.message,
    error.stack ?? '',
    inspect(error, { depth: 5 }),
    JSON.stringify(error),
  ];
  for (const form of forms) for (const secret of SECRETS) expect(form).not.toContain(secret);
  expect(error.cause).toBeUndefined();
  return error;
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

/** Tutti i file sotto `dir`, senza i file AppleDouble `._*` del disco esterno (D-72). */
function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith('._')) return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? listFiles(path) : [path];
  });
}

describe('modulo: solo Ferma e Riavvia', () => {
  it('esporta solo i due comandi, il controllo puro e l’errore', () => {
    expect(Object.keys(giantsControl).sort()).toEqual([
      'GiantsControlError',
      'assertAllowedCommand',
      'restartServer',
      'stopServer',
    ]);
  });

  it('il codice di produzione non contiene save_settings né delete_log (P-12)', () => {
    const files = ['api', 'server', 'core', 'shared', 'src'].flatMap((dir) =>
      listFiles(join(root, dir)),
    );
    expect(
      files.some((file) => file.endsWith(join('server', 'sources', 'giants-control.ts'))),
    ).toBe(true);
    const found = files.filter((file) =>
      /save_settings|delete_log/i.test(readFileSync(file, 'utf8')),
    );
    expect(found).toEqual([]);
  });
});

describe('assertAllowedCommand: la lista chiusa', () => {
  const at = (path: string, base = BASE) => new URL(path, base);
  const index = (query = 'lang=en') => at(`/index.html?${query}`);
  const form = (fields: Record<string, string>) => new URLSearchParams(fields);
  const stop = { stop_server: 'Stop' };
  const restart = { restart_server: 'Restart' };

  it('ammette solo Ferma e Riavvia, esattamente come in §6.5', () => {
    expect(assertAllowedCommand({ method: 'POST', url: index(), body: form(stop) }, BASE)).toBe(
      'stopServer',
    );
    expect(assertAllowedCommand({ method: 'POST', url: index(), body: form(restart) }, BASE)).toBe(
      'restartServer',
    );
  });

  const forbidden: [string, OutgoingRequest][] = [
    ['metodo GET', { method: 'GET', url: index(), body: form(stop) }],
    ['metodo PUT', { method: 'PUT', url: index(), body: form(stop) }],
    ['percorso diverso', { method: 'POST', url: at('/mods.html?lang=en'), body: form(stop) }],
    [
      'percorso con parametro nascosto',
      {
        method: 'POST',
        url: at('/index.html%3Flang=en'),
        body: form(stop),
      },
    ],
    [
      'altra origine',
      {
        method: 'POST',
        url: at('/index.html?lang=en', 'http://altro.example.test:8080'),
        body: form(stop),
      },
    ],
    [
      'altra porta',
      {
        method: 'POST',
        url: at('/index.html?lang=en', 'http://giants.example.test:9090'),
        body: form(stop),
      },
    ],
    ['senza corpo', { method: 'POST', url: index(), body: null }],
    ['corpo vuoto', { method: 'POST', url: index(), body: form({}) }],
    ['valore diverso', { method: 'POST', url: index(), body: form({ stop_server: 'Altro' }) }],
    [
      'i due pulsanti insieme',
      { method: 'POST', url: index(), body: form({ ...stop, ...restart }) },
    ],
    ['campo in più', { method: 'POST', url: index(), body: form({ ...stop, extra: '1' }) }],
    [
      'invio del form di configurazione',
      {
        method: 'POST',
        url: index(),
        body: form({ ['save' + '_settings']: 'Save' }),
      },
    ],
    [
      'eliminazione di un log',
      {
        method: 'POST',
        url: at('/logs.html?lang=en'),
        body: form({ ['delete' + '_log']: 'a.txt' }),
      },
    ],
    [
      'eliminazione di un log nell’indirizzo',
      {
        method: 'POST',
        url: index('lang=en&' + 'delete' + '_log=a.txt'),
        body: form(stop),
      },
    ],
    ['senza lang', { method: 'POST', url: index(''), body: form(stop) }],
    ['lang diverso', { method: 'POST', url: index('lang=it'), body: form(stop) }],
    [
      'parametro in più nell’indirizzo',
      { method: 'POST', url: index('lang=en&x=1'), body: form(stop) },
    ],
    ['lang ripetuto', { method: 'POST', url: index('lang=en&lang=en'), body: form(stop) }],
    [
      'credenziali nell’indirizzo',
      {
        method: 'POST',
        url: at('/index.html?lang=en', 'http://u:p@giants.example.test:8080'),
        body: form(stop),
      },
    ],
    ['frammento', { method: 'POST', url: at('/index.html?lang=en#mods'), body: form(stop) }],
  ];

  it.each(forbidden)('rifiuta: %s', (_case, request) => {
    expect(() => assertAllowedCommand(request, BASE)).toThrow(GiantsControlError);
    try {
      assertAllowedCommand(request, BASE);
    } catch (error) {
      expect(error).toBeInstanceOf(GiantsControlError);
      expect((error as GiantsControlError).reason).toBe('FORBIDDEN_REQUEST');
    }
  });
});

describe.each([
  ['stopServer', stopServer, { stop_server: 'Stop' }],
  ['restartServer', restartServer, { restart_server: 'Restart' }],
] as const)('%s', (_name, command, fields) => {
  it('invia una sola POST /index.html?lang=en con il corpo fisso e il cookie di sessione', async () => {
    const session = await newSession();
    const fetchMock = fakeFetch(async () => new Response(GAME_PAGE));
    await command(CONFIG, session, { fetch: fetchMock });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const request = sent(fetchMock);
    expect(request.method).toBe('POST');
    expect(request.url.origin).toBe(BASE);
    expect(request.url.pathname).toBe('/index.html');
    expect([...request.url.searchParams]).toEqual([['lang', 'en']]);
    expect(Object.fromEntries(request.body ?? [])).toEqual(fields);
    expect(request.headers.get('Cookie')).toBe(`SessionID=${COOKIE_VALUE}`);
    // Nessun reindirizzamento si segue (D-76) e nessuna credenziale nell'indirizzo
    expect(request.init?.redirect).toBe('manual');
    expect(request.url.username).toBe('');
    expect(request.url.search).not.toContain('password');
  });

  it('accetta un reindirizzamento sullo stesso host, senza seguirlo', async () => {
    const session = await newSession();
    const fetchMock = fakeFetch(
      async () => new Response(null, { status: 302, headers: { Location: '/index.html?lang=en' } }),
    );
    await expect(command(CONFIG, session, { fetch: fetchMock })).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('legge solo l’inizio di una pagina grande e chiude la connessione', async () => {
    const session = await newSession();
    const cancel = vi.fn();
    let sentBytes = 0;
    const chunk = new TextEncoder().encode('x'.repeat(16 * 1024));
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sentBytes += chunk.byteLength;
        controller.enqueue(chunk);
      },
      cancel,
    });
    const fetchMock = fakeFetch(async () => new Response(body));
    await command(CONFIG, session, { fetch: fetchMock });
    expect(cancel).toHaveBeenCalled();
    // Molto meno dei 2 MB di una pagina vera
    expect(sentBytes).toBeLessThan(512 * 1024);
  });

  it.each([401, 403])('con lo stato %i la sessione è rifiutata (LOGIN_FAILED)', async (status) => {
    const session = await newSession();
    const fetchMock = fakeFetch(async () => new Response('vietato', { status }));
    const error = await expectControlError(
      command(CONFIG, session, { fetch: fetchMock }),
      'LOGIN_FAILED',
    );
    expect(error.status).toBe(status);
  });

  it('con la pagina di accesso al posto della risposta la sessione è rifiutata', async () => {
    const session = await newSession();
    const fetchMock = fakeFetch(async () => new Response(LOGIN_PAGE));
    await expectControlError(command(CONFIG, session, { fetch: fetchMock }), 'LOGIN_FAILED');
  });

  it('con uno stato 5xx dà HTTP_STATUS e non riprova', async () => {
    const session = await newSession();
    const fetchMock = fakeFetch(async () => new Response('errore', { status: 500 }));
    const error = await expectControlError(
      command(CONFIG, session, { fetch: fetchMock }),
      'HTTP_STATUS',
    );
    expect(error.status).toBe(500);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['un altro host', 'http://altro.example.test/'],
    ['una destinazione illeggibile', 'http://[::'],
  ])('con un reindirizzamento verso %s dà REDIRECT', async (_case, location) => {
    const session = await newSession();
    const fetchMock = fakeFetch(
      async () => new Response(null, { status: 302, headers: { Location: location } }),
    );
    await expectControlError(command(CONFIG, session, { fetch: fetchMock }), 'REDIRECT');
  });

  it('con un errore di rete dà NETWORK, con il solo codice e senza il testo dell’errore', async () => {
    const session = await newSession();
    const fetchMock = fakeFetch(async () => {
      throw new TypeError(`fetch failed ${BASE} ${COOKIE_VALUE}`, {
        cause: Object.assign(new Error(`connect ${BASE}`), { code: 'ECONNREFUSED' }),
      });
    });
    const error = await expectControlError(
      command(CONFIG, session, { fetch: fetchMock }),
      'NETWORK',
    );
    expect(error.code).toBe('ECONNREFUSED');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('senza risposta entro il tempo massimo dà TIMEOUT e non riprova', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const session = await newSession();
    const fetchMock = hangingFetch();
    const pending = expectControlError(command(CONFIG, session, { fetch: fetchMock }), 'TIMEOUT');
    await vi.advanceTimersByTimeAsync(GIANTS_TIMEOUT_MS);
    await pending;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
