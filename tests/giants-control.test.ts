// Comandi di scrittura sull'interfaccia GIANTS (T-49, T-50; P-12, P-04, D-108, D-112; 02-design.md §6.5).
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
  GIANTS_UPLOAD_MAX_BYTES,
  GiantsControlError,
  MOD_COMMAND_TIMEOUT_MS,
  MOD_UPLOAD_TIMEOUT_MS,
  activateMods,
  assertAllowedCommand,
  assertAllowedUpload,
  deactivateMods,
  deleteMod,
  restartServer,
  startServer,
  stopServer,
  uploadMod,
  type GiantsControlErrorReason,
  type ModUpload,
  type UploadRequest,
} from '../server/sources/giants-control';
import type { formUpload } from '../server/sources/form-fetch';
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

// Campi di Avvia come li legge `parseHomePage` dal fixture a partita ferma con lo slot 1 (T-50)
const START_FIELDS = [
  ['game_name', 'Partita di prova'],
  ['admin_password', 'finta-admin-1'],
  ['game_password', 'finta-gioco-2'],
  ['savegame', '1'],
  ['mp_language', 'it'],
  ['auto_save_interval', '20'],
  ['stats_interval', '60'],
  ['pause_game_if_empty', '2'],
] as const;
// I quattro campi che partono solo con uno slot vuoto (partita nuova)
const NEW_GAME_FIELDS = [
  ['map_start', 'FS25_Illschwang.zip_Illschwang'],
  ['initialMoney', '100000'],
  ['initialLoan', '0'],
  ['economicDifficulty', '3'],
] as const;
const START_BODY: Record<string, string> = {
  ...Object.fromEntries(START_FIELDS),
  start_server: 'Start',
};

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

describe('modulo: solo Ferma, Riavvia, Avvia e le azioni sulle mod', () => {
  it('esporta solo i comandi della lista, i controlli puri, l’errore, i tempi e il limite dell’upload', () => {
    expect(Object.keys(giantsControl).sort()).toEqual([
      'GIANTS_UPLOAD_MAX_BYTES',
      'GiantsControlError',
      'MOD_COMMAND_TIMEOUT_MS',
      'MOD_UPLOAD_TIMEOUT_MS',
      'activateMods',
      'assertAllowedCommand',
      'assertAllowedUpload',
      'deactivateMods',
      'deleteMod',
      'restartServer',
      'startServer',
      'stopServer',
      'uploadMod',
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

  it('ammette solo Ferma, Riavvia e Avvia, esattamente come in §6.5', () => {
    expect(assertAllowedCommand({ method: 'POST', url: index(), body: form(stop) }, BASE)).toBe(
      'stopServer',
    );
    expect(assertAllowedCommand({ method: 'POST', url: index(), body: form(restart) }, BASE)).toBe(
      'restartServer',
    );
    expect(
      assertAllowedCommand({ method: 'POST', url: index(), body: form(START_BODY) }, BASE),
    ).toBe('startServer');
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
    // Avvia: solo i campi del form di avvio che il sito conosce, con valori della forma attesa
    [
      'Avvia senza i campi',
      { method: 'POST', url: index(), body: form({ start_server: 'Start' }) },
    ],
    [
      'Avvia con un valore del pulsante diverso',
      { method: 'POST', url: index(), body: form({ ...START_BODY, start_server: 'Altro' }) },
    ],
    [
      'Avvia con un campo sconosciuto',
      { method: 'POST', url: index(), body: form({ ...START_BODY, server_note: 'x' }) },
    ],
    [
      'Avvia con il pulsante Save',
      {
        method: 'POST',
        url: index(),
        body: form({ ...START_BODY, ['save' + '_settings']: 'Save' }),
      },
    ],
    [
      'Avvia con Stop',
      { method: 'POST', url: index(), body: form({ ...START_BODY, stop_server: 'Stop' }) },
    ],
    [
      'Avvia con un valore fuori forma',
      { method: 'POST', url: index(), body: form({ ...START_BODY, stats_interval: '60; x' }) },
    ],
    [
      'Avvia con la partita nuova a metà',
      { method: 'POST', url: index(), body: form({ ...START_BODY, map_start: 'default_MapUS' }) },
    ],
    [
      'Avvia senza un campo sempre attivo',
      {
        method: 'POST',
        url: index(),
        body: form(
          Object.fromEntries(Object.entries(START_BODY).filter(([name]) => name !== 'mp_language')),
        ),
      },
    ],
    [
      'Avvia con un campo ripetuto',
      {
        method: 'POST',
        url: index(),
        body: new URLSearchParams([...new URLSearchParams(START_BODY), ['savegame', '2']]),
      },
    ],
    [
      'Avvia con un parametro in più nell’indirizzo',
      { method: 'POST', url: index('lang=en&x=1'), body: form(START_BODY) },
    ],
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

describe('assertAllowedCommand: i campi di Avvia', () => {
  const index = new URL('/index.html?lang=en', BASE);
  const allowed = (fields: Record<string, string>) =>
    assertAllowedCommand({ method: 'POST', url: index, body: new URLSearchParams(fields) }, BASE);

  it('ammette la partita nuova con tutti e quattro i campi', () => {
    expect(allowed({ ...START_BODY, ...Object.fromEntries(NEW_GAME_FIELDS) })).toBe('startServer');
  });

  it('ammette la casella crossplay segnata, e non la richiede', () => {
    expect(allowed({ ...START_BODY, crossplay_allowed: 'on' })).toBe('startServer');
    expect(allowed(START_BODY)).toBe('startServer');
  });
});

describe.each([
  ['stopServer', stopServer, { stop_server: 'Stop' }],
  ['restartServer', restartServer, { restart_server: 'Restart' }],
  [
    'startServer',
    (config: typeof CONFIG, session: Awaited<ReturnType<typeof newSession>>, deps: object) =>
      startServer(config, session, START_FIELDS, deps),
    START_BODY,
  ],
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

  it('manda gli header di un form premuto in Chrome: Content-Type senza charset, Origin e Referer (D-117)', async () => {
    const session = await newSession();
    const fetchMock = fakeFetch(async () => new Response(GAME_PAGE));
    await command(CONFIG, session, { fetch: fetchMock });

    const { headers, url } = sent(fetchMock);
    // `fetch` mette da solo `;charset=UTF-8` solo se manca il Content-Type: qui c'è e non ha charset
    expect(headers.get('Content-Type')).toBe('application/x-www-form-urlencoded');
    expect(headers.get('Origin')).toBe(BASE);
    expect(headers.get('Referer')).toBe(url.href);
    expect(headers.get('Referer')).toBe(`${BASE}/index.html?lang=en`);
    expect(headers.get('Accept')).toContain('text/html');
    expect(headers.get('Accept-Language')).toBe('en');
    expect(headers.get('User-Agent')).toBe('Mozilla/5.0 (compatible; FS25-Monitor)');
    expect(headers.get('Cookie')).toBe(`SessionID=${COOKIE_VALUE}`);
    expect(headers.get('Cache-Control')).toBe('max-age=0');
    expect(headers.get('Upgrade-Insecure-Requests')).toBe('1');
  });

  it('restituisce lo stato HTTP della risposta, senza rimando se non c’è', async () => {
    const session = await newSession();
    const fetchMock = fakeFetch(async () => new Response(GAME_PAGE));
    await expect(command(CONFIG, session, { fetch: fetchMock })).resolves.toEqual({
      status: 200,
      redirectPath: null,
      xStatus: null,
    });
  });

  it('accetta un reindirizzamento sullo stesso host, senza seguirlo', async () => {
    const session = await newSession();
    const fetchMock = fakeFetch(
      async () => new Response(null, { status: 302, headers: { Location: '/index.html?lang=en' } }),
    );
    // Del rimando si tiene solo il percorso: mai i parametri né l'indirizzo
    await expect(command(CONFIG, session, { fetch: fetchMock })).resolves.toEqual({
      status: 302,
      redirectPath: '/index.html',
      xStatus: null,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['con il 303 di GIANTS', 303, '/index.html?lang=en', '/index.html'],
    ['con un indirizzo intero sullo stesso host', 303, `${BASE}/index.html?lang=en`, '/index.html'],
    ['senza destinazione', 303, null, null],
    ['con un percorso fuori forma', 303, '/index.html;x=%20y', null],
  ] as const)('il rimando %s dà il percorso %s', async (_case, status, location, redirectPath) => {
    const session = await newSession();
    const fetchMock = fakeFetch(
      async () =>
        new Response(null, {
          status,
          headers: location === null ? {} : { Location: location },
        }),
    );
    await expect(command(CONFIG, session, { fetch: fetchMock })).resolves.toEqual({
      status,
      redirectPath,
      xStatus: null,
    });
  });

  // Chrome ottiene `x-status=-2` quando GIANTS esegue Stop (cattura DevTools dell'11/12): il sito lo scrive nel log (D-118)
  it.each([
    ['«-2» come nel Chrome di Andrea', 'index.html?lang=en&x-status=-2', '-2'],
    ['zero', '/index.html?lang=en&x-status=0', '0'],
    ['nessun parametro', 'index.html?lang=en', null],
    ['un valore che non è un numero', '/index.html?lang=en&x-status=abc', null],
    ['un numero troppo lungo', '/index.html?lang=en&x-status=123456789', null],
    ['un valore che contiene altro', '/index.html?x-status=-2%26password%3D1', null],
  ] as const)('legge x-status dal rimando: %s', async (_case, location, xStatus) => {
    const session = await newSession();
    const fetchMock = fakeFetch(
      async () => new Response(null, { status: 303, headers: { Location: location } }),
    );
    const receipt = await command(CONFIG, session, { fetch: fetchMock });
    expect(receipt.xStatus).toBe(xStatus);
    // Del rimando resta sempre solo il percorso, mai i parametri
    expect(JSON.stringify(receipt)).not.toContain('lang=en');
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

describe('startServer: i campi', () => {
  it('manda i campi letti dalla pagina e poi il pulsante Start, nell’ordine del form', async () => {
    const session = await newSession();
    const fetchMock = fakeFetch(async () => new Response(GAME_PAGE));
    await startServer(CONFIG, session, START_FIELDS, { fetch: fetchMock });
    expect([...(sent(fetchMock).body ?? [])]).toEqual([...START_FIELDS, ['start_server', 'Start']]);
  });

  it('con la partita nuova manda anche mappa, soldi, prestito e difficoltà', async () => {
    const session = await newSession();
    const fetchMock = fakeFetch(async () => new Response(GAME_PAGE));
    const fields = [START_FIELDS[0], ...NEW_GAME_FIELDS, ...START_FIELDS.slice(1)];
    await startServer(CONFIG, session, fields, { fetch: fetchMock });
    expect(Object.fromEntries(sent(fetchMock).body ?? [])).toEqual({
      ...START_BODY,
      ...Object.fromEntries(NEW_GAME_FIELDS),
    });
  });

  it.each([
    ['nessun campo', []],
    ['un campo in meno', START_FIELDS.slice(1)],
    ['la partita nuova a metà', [...START_FIELDS, NEW_GAME_FIELDS[0]]],
    ['un valore fuori forma', [...START_FIELDS.slice(0, 4), ['pause_game_if_empty', 'x y']]],
    ['un campo ripetuto', [...START_FIELDS, START_FIELDS[0]]],
  ])('con %s non invia nulla (FORBIDDEN_REQUEST)', async (_case, fields) => {
    const session = await newSession();
    const fetchMock = fakeFetch(async () => new Response(GAME_PAGE));
    const error = await expectControlError(
      startServer(CONFIG, session, fields as never, { fetch: fetchMock }),
      'FORBIDDEN_REQUEST',
    );
    expect(error.command).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('un campo non della lista (anche se arrivasse dal form) non parte mai', async () => {
    const session = await newSession();
    const fetchMock = fakeFetch(async () => new Response(GAME_PAGE));
    await expectControlError(
      startServer(CONFIG, session, [...START_FIELDS, ['game_name', 'x']] as never, {
        fetch: fetchMock,
      }),
      'FORBIDDEN_REQUEST',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// --- Mod (T-51, R-45) ---------------------------------------------------------------------------

describe('assertAllowedCommand: le azioni sulle mod', () => {
  const at = (path: string) => new URL(path, BASE);
  const index = at('/index.html?lang=en');
  const mods = at('/mods.html?lang=en');
  const allowed = (url: URL, fields: [string, string][]) =>
    assertAllowedCommand({ method: 'POST', url, body: new URLSearchParams(fields) }, BASE);
  const forbidden = (url: URL, fields: [string, string][], method = 'POST') =>
    expect(() =>
      assertAllowedCommand({ method, url, body: new URLSearchParams(fields) }, BASE),
    ).toThrow(GiantsControlError);

  it('ammette Attiva e Disattiva con da 1 a 5 caselle e il pulsante, esattamente come i form della pagina', () => {
    expect(
      allowed(index, [
        ['modactivate_FS25_Uno.zip', 'on'],
        ['activate_mods', 'Activate'],
      ]),
    ).toBe('activateMods');
    expect(
      allowed(index, [
        ['moddeactivate_FS25_Uno.zip', 'on'],
        ['moddeactivate_FS25_Due.zip', 'on'],
        ['moddeactivate_FS25_Tre.zip', 'on'],
        ['moddeactivate_FS25_Quattro.zip', 'on'],
        ['moddeactivate_FS25_Cinque.zip', 'on'],
        ['deactivate_mods', 'Deactivate'],
      ]),
    ).toBe('deactivateMods');
  });

  it('ammette Elimina con il solo pulsante deleteactive o deleteinactive e il file come valore', () => {
    expect(allowed(mods, [['deleteactive', 'FS25_Uno.zip']])).toBe('deleteActiveMod');
    expect(allowed(mods, [['deleteinactive', 'FS25_Uno.zip']])).toBe('deleteInactiveMod');
  });

  const box = (file: string): [string, string] => ['modactivate_' + file, 'on'];
  const button: [string, string] = ['activate_mods', 'Activate'];

  it.each([
    ['nessuna casella', index, [button]],
    ['senza il pulsante', index, [box('FS25_Uno.zip')]],
    ['il pulsante sbagliato', index, [box('FS25_Uno.zip'), ['activate_mods', 'Altro']]],
    ['sei caselle', index, [...'ABCDEF'].map((l) => box(`FS25_${l}.zip`)).concat([button])],
    ['la stessa mod due volte', index, [box('FS25_Uno.zip'), box('FS25_Uno.zip'), button]],
    ['una casella con un valore diverso da on', index, [['modactivate_FS25_Uno.zip', '1'], button]],
    ['un file che non è .zip', index, [box('FS25_Uno.dlc'), button]],
    ['un nome con una barra', index, [box('../x.zip'), button]],
    ['un nome con uno spazio', index, [box('FS25 Uno.zip'), button]],
    ['un nome che comincia con un punto', index, [box('.zip'), button]],
    [
      'Attiva e Disattiva insieme',
      index,
      [box('FS25_Uno.zip'), button, ['deactivate_mods', 'Deactivate']],
    ],
    [
      'una casella di Disattiva con il pulsante di Attiva',
      index,
      [['moddeactivate_FS25_Uno.zip', 'on'], button],
    ],
    ['un campo in più', index, [box('FS25_Uno.zip'), button, ['extra', '1']]],
    ['Elimina sulla pagina iniziale', index, [['deleteactive', 'FS25_Uno.zip']]],
    ['Attiva sulla pagina Mod', mods, [box('FS25_Uno.zip'), button]],
    ['Elimina senza file', mods, [['deleteactive', '']]],
    [
      'Elimina di due file',
      mods,
      [
        ['deleteactive', 'FS25_Uno.zip'],
        ['deleteactive', 'FS25_Due.zip'],
      ],
    ],
    ['Elimina di un DLC', mods, [['deleteactive', 'pdlc_extra.dlc']]],
    ['Elimina con un percorso', mods, [['deleteinactive', 'mods/FS25_Uno.zip']]],
    ['Elimina con un altro pulsante', mods, [['delete' + 'all', 'FS25_Uno.zip']]],
    [
      'Elimina con un campo in più',
      mods,
      [
        ['deleteactive', 'FS25_Uno.zip'],
        ['x', '1'],
      ],
    ],
    ['la pagina Mod con Stop', mods, [['stop_server', 'Stop']]],
    ['il form di caricamento delle mod', at('/mods.html?lang=en'), [['modFile', 'FS25_Uno.zip']]],
  ] as [string, URL, [string, string][]][])('rifiuta: %s', (_case, url, fields) => {
    forbidden(url, fields);
  });

  it('rifiuta il metodo GET e un indirizzo con parametri in più', () => {
    forbidden(index, [box('FS25_Uno.zip'), button], 'GET');
    forbidden(at('/mods.html?lang=en&x=1'), [['deleteactive', 'FS25_Uno.zip']]);
    forbidden(at('/mods.html'), [['deleteactive', 'FS25_Uno.zip']]);
  });
});

describe.each([
  [
    'activateMods',
    activateMods,
    '/index.html',
    {
      'modactivate_FS25_Uno.zip': 'on',
      'modactivate_FS25_Due.zip': 'on',
      activate_mods: 'Activate',
    },
  ],
  [
    'deactivateMods',
    deactivateMods,
    '/index.html',
    {
      'moddeactivate_FS25_Uno.zip': 'on',
      'moddeactivate_FS25_Due.zip': 'on',
      deactivate_mods: 'Deactivate',
    },
  ],
] as const)('%s', (_name, command, path, body) => {
  const files = ['FS25_Uno.zip', 'FS25_Due.zip'];

  it(`invia una sola POST ${path}?lang=en con una casella per file e il pulsante`, async () => {
    const session = await newSession();
    const fetchMock = fakeFetch(async () => new Response(GAME_PAGE));
    await command(CONFIG, session, files, { fetch: fetchMock });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const request = sent(fetchMock);
    expect(request.method).toBe('POST');
    expect(request.url.pathname).toBe(path);
    expect([...request.url.searchParams]).toEqual([['lang', 'en']]);
    expect(Object.fromEntries(request.body ?? [])).toEqual(body);
    expect(request.headers.get('Cookie')).toBe(`SessionID=${COOKIE_VALUE}`);
    expect(request.headers.get('Content-Type')).toBe('application/x-www-form-urlencoded');
    expect(request.init?.redirect).toBe('manual');
  });

  it.each([
    ['nessun file', []],
    ['sei file', ['A', 'B', 'C', 'D', 'E', 'F'].map((l) => `FS25_${l}.zip`)],
    ['un file ripetuto', ['FS25_Uno.zip', 'FS25_Uno.zip']],
    ['un nome con la barra', ['../FS25_Uno.zip']],
    ['un DLC', ['pdlc_extra.dlc']],
  ])('con %s non invia nulla (FORBIDDEN_REQUEST)', async (_case, bad) => {
    const session = await newSession();
    const fetchMock = fakeFetch(async () => new Response(GAME_PAGE));
    const error = await expectControlError(
      command(CONFIG, session, bad, { fetch: fetchMock }),
      'FORBIDDEN_REQUEST',
    );
    expect(error.command).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('restituisce lo stato HTTP e il solo percorso del rimando, come i comandi del server', async () => {
    const session = await newSession();
    const fetchMock = fakeFetch(
      async () =>
        new Response(null, {
          status: 303,
          headers: { Location: 'index.html?lang=en&x-status=-2' },
        }),
    );
    await expect(command(CONFIG, session, files, { fetch: fetchMock })).resolves.toEqual({
      status: 303,
      redirectPath: '/index.html',
      xStatus: '-2',
    });
  });

  it('senza risposta entro il tempo delle mod dà TIMEOUT e non riprova', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const session = await newSession();
    const fetchMock = hangingFetch();
    const pending = expectControlError(
      command(CONFIG, session, files, { fetch: fetchMock }),
      'TIMEOUT',
    );
    // Più largo di quello dei comandi del server: eliminare o spostare file può richiedere più tempo
    expect(MOD_COMMAND_TIMEOUT_MS).toBeGreaterThan(GIANTS_TIMEOUT_MS);
    await vi.advanceTimersByTimeAsync(MOD_COMMAND_TIMEOUT_MS);
    await pending;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('rifiuta la sessione con lo stato 401 e un errore 500 senza riprovare', async () => {
    const session = await newSession();
    await expectControlError(
      command(CONFIG, session, files, {
        fetch: fakeFetch(async () => new Response('x', { status: 401 })),
      }),
      'LOGIN_FAILED',
    );
    const fetchMock = fakeFetch(async () => new Response('x', { status: 500 }));
    await expectControlError(command(CONFIG, session, files, { fetch: fetchMock }), 'HTTP_STATUS');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('deleteMod', () => {
  it.each([
    [true, 'deleteactive'],
    [false, 'deleteinactive'],
  ])(
    'con la mod attiva = %s invia POST /mods.html?lang=en con il solo pulsante %s',
    async (active, field) => {
      const session = await newSession();
      const fetchMock = fakeFetch(async () => new Response(GAME_PAGE));
      await deleteMod(CONFIG, session, 'FS25_Uno.zip', active, { fetch: fetchMock });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const request = sent(fetchMock);
      expect(request.method).toBe('POST');
      expect(request.url.pathname).toBe('/mods.html');
      expect([...request.url.searchParams]).toEqual([['lang', 'en']]);
      expect([...(request.body ?? [])]).toEqual([[field, 'FS25_Uno.zip']]);
      expect(request.headers.get('Cookie')).toBe(`SessionID=${COOKIE_VALUE}`);
      expect(request.headers.get('Referer')).toBe(`${BASE}/mods.html?lang=en`);
    },
  );

  it.each(['', '../FS25_Uno.zip', 'FS25 Uno.zip', 'pdlc_extra.dlc', 'FS25_Uno.zip&x=1'])(
    'con il file «%s» non invia nulla (FORBIDDEN_REQUEST)',
    async (file) => {
      const session = await newSession();
      const fetchMock = fakeFetch(async () => new Response(GAME_PAGE));
      await expectControlError(
        deleteMod(CONFIG, session, file, true, { fetch: fetchMock }),
        'FORBIDDEN_REQUEST',
      );
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe('assertAllowedUpload', () => {
  const url = (path = '/mods.html?lang=en', base = BASE) => new URL(path, base);
  const request = (overrides: Partial<UploadRequest> = {}): UploadRequest => ({
    method: 'POST',
    url: url(),
    fileName: 'FS25_Uno.zip',
    size: 1000,
    ...overrides,
  });

  it('ammette solo POST /mods.html?lang=en con uno zip di nome e peso validi', () => {
    expect(assertAllowedUpload(request(), BASE)).toBe('uploadMod');
    expect(assertAllowedUpload(request({ size: 1 }), BASE)).toBe('uploadMod');
    expect(assertAllowedUpload(request({ size: GIANTS_UPLOAD_MAX_BYTES }), BASE)).toBe('uploadMod');
  });

  it.each([
    ['metodo GET', { method: 'GET' }],
    ['metodo PUT', { method: 'PUT' }],
    ['percorso della pagina iniziale', { url: url('/index.html?lang=en') }],
    ['senza parametri', { url: url('/mods.html') }],
    ['un parametro in più', { url: url('/mods.html?lang=en&x=1') }],
    ['lingua diversa', { url: url('/mods.html?lang=it') }],
    ['altra origine', { url: url('/mods.html?lang=en', 'http://altro.example.test:8080') }],
    ['altra porta', { url: url('/mods.html?lang=en', 'http://giants.example.test:9090') }],
    ['frammento', { url: url('/mods.html?lang=en#modUpload') }],
    ['credenziali', { url: url('/mods.html?lang=en', 'http://u:p@giants.example.test:8080') }],
    ['un DLC', { fileName: 'pdlc_extra.dlc' }],
    ['un nome con la barra', { fileName: '../FS25_Uno.zip' }],
    ['un nome con gli spazi', { fileName: 'FS25 Uno.zip' }],
    ['un nome con le virgolette', { fileName: 'FS25"Uno.zip' }],
    ['un nome vuoto', { fileName: '' }],
    ['peso zero', { size: 0 }],
    ['peso negativo', { size: -5 }],
    ['peso con la virgola', { size: 10.5 }],
    ['peso non numerico', { size: Number.NaN }],
    ['peso oltre il limite di GIANTS', { size: GIANTS_UPLOAD_MAX_BYTES + 1 }],
  ] as const)('rifiuta: %s', (_case, overrides) => {
    try {
      assertAllowedUpload(request(overrides), BASE);
    } catch (error) {
      expect(error).toBeInstanceOf(GiantsControlError);
      expect((error as GiantsControlError).reason).toBe('FORBIDDEN_REQUEST');
      return;
    }
    throw new Error('doveva rifiutare');
  });

  it('il corpo a campi di un upload non passa da assertAllowedCommand', () => {
    const body = new URLSearchParams({ file_upload: 'Upload' });
    expect(() => assertAllowedCommand({ method: 'POST', url: url(), body }, BASE)).toThrow(
      GiantsControlError,
    );
  });
});

describe('uploadMod', () => {
  const content = (): AsyncIterable<Uint8Array> =>
    (async function* () {
      await Promise.resolve();
      yield new Uint8Array([1, 2, 3]);
    })();
  const zip = (overrides: Partial<ModUpload> = {}): ModUpload => ({
    fileName: 'FS25_Uno.zip',
    size: 3,
    content: content(),
    ...overrides,
  });
  type UploadMock = Mock<typeof formUpload>;
  const fakeUpload = (impl: (...args: Parameters<typeof formUpload>) => Promise<Response>) =>
    vi.fn<typeof formUpload>(impl);
  const redirect = (): Response =>
    new Response(null, {
      status: 303,
      headers: { Location: 'mods.html?lang=en&x-status=-2' },
    });
  const hanging = (): UploadMock =>
    fakeUpload(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );

  it('invia una sola POST /mods.html?lang=en con il file e il pulsante, con la sessione', async () => {
    const session = await newSession();
    const upload = fakeUpload(async () => redirect());
    const file = zip();
    const receipt = await uploadMod(CONFIG, session, file, { upload });

    expect(upload).toHaveBeenCalledTimes(1);
    const [url, init] = upload.mock.calls[0] ?? [];
    expect(url?.href).toBe(`${BASE}/mods.html?lang=en`);
    expect(init?.file).toEqual({
      field: 'file',
      fileName: 'FS25_Uno.zip',
      contentType: 'application/zip',
      size: 3,
      content: file.content,
    });
    expect(init?.fields).toEqual([['file_upload', 'Upload']]);
    const headers = init?.headers;
    expect(headers?.get('Cookie')).toBe(`SessionID=${COOKIE_VALUE}`);
    expect(headers?.get('Origin')).toBe(BASE);
    expect(headers?.get('Referer')).toBe(`${BASE}/mods.html?lang=en`);
    expect(receipt).toEqual({ status: 303, redirectPath: '/mods.html', xStatus: '-2' });
  });

  it('il tempo massimo è 260 s, meno dei 300 della funzione', () => {
    expect(MOD_UPLOAD_TIMEOUT_MS).toBe(260_000);
  });

  it.each([
    ['un DLC', { fileName: 'pdlc_extra.dlc' }],
    ['un nome con la barra', { fileName: '../FS25_Uno.zip' }],
    ['peso zero', { size: 0 }],
    ['peso oltre il limite di GIANTS', { size: GIANTS_UPLOAD_MAX_BYTES + 1 }],
  ])('con %s non invia nulla (FORBIDDEN_REQUEST)', async (_case, overrides) => {
    const session = await newSession();
    const upload = fakeUpload(async () => redirect());
    const error = await expectControlError(
      uploadMod(CONFIG, session, zip(overrides), { upload }),
      'FORBIDDEN_REQUEST',
    );
    expect(error.command).toBeNull();
    expect(upload).not.toHaveBeenCalled();
  });

  it('senza risposta entro il tempo dà TIMEOUT, ferma l’invio e non riprova', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const session = await newSession();
    const upload = hanging();
    const pending = expectControlError(
      uploadMod(CONFIG, session, zip(), { upload, timeoutMs: 5000 }),
      'TIMEOUT',
    );
    await vi.advanceTimersByTimeAsync(5000);
    const error = await pending;
    expect(error.command).toBe('uploadMod');
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  });

  it.each([401, 403])('con lo stato %i la sessione è rifiutata (LOGIN_FAILED)', async (status) => {
    const session = await newSession();
    const upload = fakeUpload(async () => new Response('x', { status }));
    await expectControlError(uploadMod(CONFIG, session, zip(), { upload }), 'LOGIN_FAILED');
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('con uno stato 500 dà HTTP_STATUS e non riprova', async () => {
    const session = await newSession();
    const upload = fakeUpload(async () => new Response('x', { status: 500 }));
    const error = await expectControlError(
      uploadMod(CONFIG, session, zip(), { upload }),
      'HTTP_STATUS',
    );
    expect(error.status).toBe(500);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('con un rimando verso un altro indirizzo dà REDIRECT e non lo segue', async () => {
    const session = await newSession();
    const upload = fakeUpload(
      async () =>
        new Response(null, { status: 302, headers: { Location: 'http://altro.example.test/' } }),
    );
    await expectControlError(uploadMod(CONFIG, session, zip(), { upload }), 'REDIRECT');
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('con la pagina di accesso al posto della risposta la sessione è rifiutata', async () => {
    const session = await newSession();
    const upload = fakeUpload(async () => new Response(LOGIN_PAGE, { status: 200 }));
    await expectControlError(uploadMod(CONFIG, session, zip(), { upload }), 'LOGIN_FAILED');
  });

  it('un errore di rete dà NETWORK con il solo codice, ferma il flusso e non riprova', async () => {
    const session = await newSession();
    const upload = fakeUpload(async () => {
      throw new Error(`fallito su ${BASE} con ${COOKIE_VALUE}`, {
        cause: Object.assign(new Error('x'), { code: 'ECONNRESET' }),
      });
    });
    const error = await expectControlError(
      uploadMod(CONFIG, session, zip(), { upload }),
      'NETWORK',
    );
    expect(error.code).toBe('ECONNRESET');
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0]?.[1].signal?.aborted).toBe(true);
  });
});
