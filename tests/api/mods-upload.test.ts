// Integrazione di POST /api/mods/upload-token e /api/mods/upload-forward (T-53; 02-design.md §3.2, §6.5; R-46;
// D-110, D-117, D-128): lo zip dal sito, in una sola funzione `api/mods/[action].ts`.
// Nessun contatto con il server di gioco né con Vercel Blob (P-03): `fetch` è finto, `formUpload` registra i byte
// che avrebbe inviato e il Blob è una mappa in memoria. Il token del Blob si firma in locale, senza rete.
// Gli indirizzi finti usano `.invalid`, un dominio che per standard non esiste mai (RFC 2606).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BlobNotFoundError } from '@vercel/blob';
import { getPayloadFromClientToken } from '@vercel/blob/client';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { GET, POST } from '../../api/mods/[action]';
import type { ApiError, ModsActionResponse } from '../../shared/api-types';
import { MOD_UPLOAD_MAX_BYTES, modUploadPathname } from '../../shared/commands';
import { MOD_COOLDOWN, cooldownCookie } from '../../server/auth/cooldown';
import { SESSION_COOKIE_NAME, createSessionToken } from '../../server/auth/session';
import { UPLOAD_BUDGET_MS } from '../../server/mod-upload';
import { MODS_PAGE, addMod, setOnline } from '../support/mods-page';

// Il trasporto va finto: i comandi di testo partono dal fetch finto e l'upload registra ciò che invia
const mocks = vi.hoisted(() => ({
  formUpload: vi.fn<(typeof import('../../server/sources/form-fetch'))['formUpload']>(),
  head: vi.fn<(typeof import('@vercel/blob'))['head']>(),
  get: vi.fn<(typeof import('@vercel/blob'))['get']>(),
  del: vi.fn<(typeof import('@vercel/blob'))['del']>(),
}));
vi.mock('../../server/sources/form-fetch', () => ({
  formFetch: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args),
  formUpload: mocks.formUpload,
}));
vi.mock('@vercel/blob', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vercel/blob')>()),
  head: mocks.head,
  get: mocks.get,
  del: mocks.del,
}));

const USER = 'utente-finto';
const SECRET = 'segreto-finto-della-sessione-0123456789';
const GIANTS_PASSWORD = 'password-admin-finta';
const GIANTS_COOKIE = 'cookie-segreto-42';
const BLOB_TOKEN = 'vercel_blob_rw_negozio123finto_segretofinto456';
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
  BLOB_READ_WRITE_TOKEN: BLOB_TOKEN,
};
// Nessuno di questi valori deve uscire nel corpo, negli header o nei log (P-04)
const SECRETS = [
  'codice-finto-del-feed',
  'giants.invalid',
  'game.invalid',
  'admin-finto',
  GIANTS_PASSWORD,
  GIANTS_COOKIE,
  SECRET,
  BLOB_TOKEN,
  'segretofinto456',
  'password=',
  'username=',
];

const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
const FEED_PLAYING = readFileSync(join(fixtures, 'feed-acceso.xml'));
// Il feed vero a partita ferma (11/12, V-1)
const FEED_NO_GAME = readFileSync(join(fixtures, 'feed-fermo.xml'), 'utf8');
const FEED_PATH = '/feed/dedicated-server-stats.xml';

const NEW_ZIP = 'FS25_ExampleNew.zip';
const UUID = '0b3e5d3a-6a7f-4a0e-9d44-5b8f7f1d2c11';
const PATHNAME = modUploadPathname(UUID, NEW_ZIP);
const SILVER = 'FS25_ExampleSilver.zip';
// Uno zip finto: i quattro byte di un file zip e un po' di contenuto, con 0x00, \r e \n dentro
const ZIP = Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]),
  Buffer.from('contenuto finto\r\n\0'.repeat(30)),
]);
const T0 = Date.UTC(2026, 11, 21, 12, 0, 0);

// --- Richieste ----------------------------------------------------------------------------------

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

const tokenEvent = (pathname: unknown = PATHNAME, multipart: unknown = true) => ({
  type: 'blob.generate-client-token',
  payload: { pathname, clientPayload: null, multipart },
});
const askToken = (body: unknown = tokenEvent(), options: RequestOptions = {}): Promise<Response> =>
  POST(modRequest('upload-token', { body, ...options }));
const forward = (body: unknown = { pathname: PATHNAME }, options: RequestOptions = {}) =>
  POST(modRequest('upload-forward', { body, ...options }));

// --- Interfaccia GIANTS finta -------------------------------------------------------------------

type Reply = () => Response | Promise<Response>;

interface Giants {
  feed?: Reply;
  login?: Reply;
  /** Le pagine Mod una dopo l'altra, l'ultima ripetuta: quella di prima dell'invio e quelle lette dopo. */
  pages?: readonly (string | Reply)[];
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
const networkFailure: Reply = () => {
  throw new TypeError('fetch failed http://giants.invalid:8080', {
    cause: Object.assign(new Error('connect giants.invalid'), { code: 'ECONNREFUSED' }),
  });
};

interface Seen {
  method: string;
  url: URL;
  cookie: string | null;
}

/** Come il fetch vero: se il limite di tempo scatta prima della risposta, la richiesta si interrompe. */
function untilAborted(
  reply: Response | Promise<Response>,
  signal: AbortSignal | null | undefined,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    signal?.addEventListener('abort', () => reject(new Error('richiesta interrotta')));
    Promise.resolve(reply).then(resolve, reject);
  });
}

/** fetch finto: smista per percorso e ricorda cosa ha ricevuto. Non ha nessun POST: l'upload non passa da qui. */
function giantsThat(replies: Giants = {}) {
  const requests: Seen[] = [];
  let pageReads = 0;
  const pages = replies.pages ?? [MODS_PAGE];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    requests.push({ method, url, cookie: new Headers(init?.headers).get('cookie') });
    if (url.pathname === FEED_PATH) return (replies.feed ?? returns(FEED_NO_GAME))();
    if (url.pathname === '/index.html' && url.searchParams.has('login')) {
      return (replies.login ?? loginOk)();
    }
    if (url.pathname === '/mods.html' && method === 'GET') {
      const page = pages[Math.min(pageReads++, pages.length - 1)] ?? '';
      return typeof page === 'function' ? untilAborted(page(), init?.signal) : new Response(page);
    }
    return new Response('non trovato', { status: 404 });
  });
  vi.stubGlobal('fetch', fetch);
  return {
    fetch,
    requests,
    pageReads: () => requests.filter((r) => r.method === 'GET' && r.url.pathname === '/mods.html'),
  };
}

// --- Invio finto a GIANTS -----------------------------------------------------------------------

interface SentUpload {
  url: URL;
  headers: Headers | undefined;
  fileName: string;
  field: string;
  contentType: string;
  declaredSize: number;
  fields: readonly (readonly [string, string])[];
  bytes: Buffer;
}

let uploads: SentUpload[];

/** GIANTS risponde come sempre con un 303, e prima legge tutto il file. */
const upload303: (typeof mocks.formUpload)['mockImplementation'] extends (fn: infer F) => unknown
  ? F
  : never = async (url, init) => {
  const chunks: Uint8Array[] = [];
  for await (const chunk of init.file.content) chunks.push(chunk);
  uploads.push({
    url,
    headers: init.headers,
    fileName: init.file.fileName,
    field: init.file.field,
    contentType: init.file.contentType,
    declaredSize: init.file.size,
    fields: init.fields,
    bytes: Buffer.concat(chunks),
  });
  return new Response(null, {
    status: 303,
    headers: { Location: 'mods.html?lang=en&x-status=-2' },
  });
};

// --- Blob finto ---------------------------------------------------------------------------------

let blobs: Map<string, Buffer>;
let cancelledStreams: number;
let headSize: number | null;

function streamOf(data: Buffer, chunkSize: number): ReadableStream<Uint8Array> {
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= data.length) {
        controller.close();
        return;
      }
      controller.enqueue(new Uint8Array(data.subarray(at, at + chunkSize)));
      at += chunkSize;
    },
    cancel() {
      cancelledStreams += 1;
    },
  });
}

type GetResult = Awaited<ReturnType<typeof mocks.get>>;

/** Quello che `get` restituisce per un Blob trovato: il flusso e i metadati (solo il peso conta per il sito). */
function found(data: Buffer, chunkSize: number, size = data.length): GetResult {
  return {
    statusCode: 200,
    stream: streamOf(data, chunkSize),
    headers: new Headers(),
    blob: {
      url: 'https://blob.invalid/x',
      downloadUrl: 'https://blob.invalid/x?download=1',
      pathname: PATHNAME,
      contentDisposition: 'attachment',
      cacheControl: 'max-age=0',
      uploadedAt: new Date(T0),
      etag: 'finto',
      contentType: 'application/zip',
      size,
    },
  };
}

/** Mette il Blob finto: `chunkSize` è la grandezza dei pezzi con cui arriva (anche sotto i 4 byte). */
function setBlob(data: Buffer | null, chunkSize = 100): void {
  blobs = new Map(data === null ? [] : [[PATHNAME, data]]);
  mocks.head.mockImplementation((pathname) => {
    const data = blobs.get(String(pathname));
    if (data === undefined) return Promise.reject(new BlobNotFoundError());
    return Promise.resolve({ size: headSize ?? data.length } as Awaited<
      ReturnType<typeof mocks.head>
    >);
  });
  mocks.get.mockImplementation((pathname) => {
    const data = blobs.get(String(pathname));
    if (data === undefined) return Promise.resolve(null);
    return Promise.resolve(found(data, chunkSize));
  });
  mocks.del.mockResolvedValue(undefined);
}

/** Le opzioni attese di `del`: il token e un limite di tempo, perché la libreria riprova da sola. */
const deleteOptions = (): unknown => ({
  token: BLOB_TOKEN,
  abortSignal: expect.any(AbortSignal) as unknown,
});

// --- Verifiche comuni ---------------------------------------------------------------------------

let errorLog: MockInstance<typeof console.error>;
let infoLog: MockInstance<typeof console.info>;

async function readError(response: Response): Promise<ApiError> {
  return (await response.clone().json()) as ApiError;
}

/** La riga `Set-Cookie` del cooldown delle mod, se c'è. */
function modCooldownOf(response: Response): string | undefined {
  return response.headers
    .getSetCookie()
    .find((line) => line.startsWith(`${MOD_COOLDOWN.cookieName}=`));
}

/** Corpo, header e log non devono contenere nessun valore segreto né il nome del file (P-04). */
async function expectNoSecrets(response: Response, tokenIsTheAnswer = false): Promise<void> {
  const headers = [...response.headers].map(([name, value]) => `${name}: ${value}`).join('\n');
  const setCookies = response.headers.getSetCookie().join('\n');
  const logs = JSON.stringify([...errorLog.mock.calls, ...infoLog.mock.calls]);
  const text = (await response.clone().text()) + headers + setCookies;
  for (const secret of SECRETS) {
    expect(text).not.toContain(secret);
    expect(logs).not.toContain(secret);
  }
  // Il nome del file è dell'utente e può stare nella risposta, ma non nel log
  expect(logs).not.toContain(NEW_ZIP);
  expect(tokenIsTheAnswer || !text.includes('vercel_blob')).toBe(true);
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
  uploads = [];
  cancelledStreams = 0;
  headSize = null;
  mocks.formUpload.mockReset();
  mocks.formUpload.mockImplementation(upload303);
  setBlob(ZIP);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// --- POST /api/mods/upload-token ----------------------------------------------------------------

describe('POST /api/mods/upload-token', () => {
  it('dà un token per quel solo percorso, solo zip, senza sovrascrivere, e non contatta nessuno', async () => {
    const { fetch } = giantsThat();
    const response = await askToken();

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const body = (await response.clone().json()) as { type: string; clientToken: string };
    expect(body.type).toBe('blob.generate-client-token');
    const payload = getPayloadFromClientToken(body.clientToken);
    expect(payload).toMatchObject({
      pathname: PATHNAME,
      allowedContentTypes: ['application/zip'],
      maximumSizeInBytes: MOD_UPLOAD_MAX_BYTES,
      allowOverwrite: false,
      addRandomSuffix: false,
      ttlDays: 1,
    });
    // Vale due ore, e nessuna richiamata del Blob verso il sito
    expect(payload.validUntil).toBe(T0 + 2 * 60 * 60 * 1000);
    expect(payload).not.toHaveProperty('onUploadCompleted');
    // Nessun contatto con GIANTS, nessuna attesa di 60 s
    expect(fetch).not.toHaveBeenCalled();
    expect(response.headers.getSetCookie()).toEqual([]);
    await expectNoSecrets(response, true);
    // Il token del Blob (quello vero, di scrittura) non è mai nella risposta
    expect(JSON.stringify(body)).not.toContain(BLOB_TOKEN);
  });

  it('non è fermato dall’attesa di 60 s: la rispetta solo l’inoltro', async () => {
    const cookie = `${MOD_COOLDOWN.cookieName}=${
      cooldownCookie(SECRET, T0 - 1000, MOD_COOLDOWN)
        .split(';')[0]
        ?.split('=')[1] ?? ''
    }`;
    const response = await askToken(tokenEvent(), { cookies: [cookie] });
    expect(response.status).toBe(200);
  });

  it.each([
    ['senza sessione', { session: false }, 401, 'UNAUTHENTICATED'],
    ['da un altro indirizzo', { origin: 'https://altro.example' }, 403, 'FORBIDDEN_ORIGIN'],
    ['senza Origin', { origin: null }, 403, 'FORBIDDEN_ORIGIN'],
  ] as const)('%s risponde %i e non genera nessun token', async (_case, options, status, code) => {
    const response = await askToken(tokenEvent(), options);
    expect(response.status).toBe(status);
    expect((await readError(response)).error).toBe(code);
  });

  it.each(['preview', 'development', ''])(
    'con VERCEL_ENV=«%s» risponde 403 COMMANDS_DISABLED',
    async (env) => {
      vi.stubEnv('VERCEL_ENV', env);
      const response = await askToken();
      expect(response.status).toBe(403);
      expect((await readError(response)).error).toBe('COMMANDS_DISABLED');
    },
  );

  it('con il metodo GET risponde 405', async () => {
    const response = await GET(modRequest('upload-token', { method: 'GET' }));
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('POST');
  });

  it.each(['', '   '])(
    'senza BLOB_READ_WRITE_TOKEN («%s») risponde 503 UPLOAD_NOT_CONFIGURED',
    async (value) => {
      vi.stubEnv('BLOB_READ_WRITE_TOKEN', value);
      const response = await askToken();
      expect(response.status).toBe(503);
      expect((await readError(response)).error).toBe('UPLOAD_NOT_CONFIGURED');
    },
  );

  it.each([
    ['un altro evento (il completamento)', { type: 'blob.upload-completed', payload: {} }],
    ['un altro evento (URL firmato)', { ...tokenEvent(), type: 'blob.generate-presigned-url' }],
    ['senza tipo', { payload: tokenEvent().payload }],
    ['senza payload', { type: 'blob.generate-client-token' }],
    ['payload non oggetto', { type: 'blob.generate-client-token', payload: 'x' }],
    ['multipart non booleano', tokenEvent(PATHNAME, 'si')],
    ['percorso non testo', tokenEvent(42)],
    ['percorso senza UUID', tokenEvent(`mod-upload/${NEW_ZIP}`)],
    ['percorso con UUID non valido', tokenEvent(`mod-upload/non-un-uuid/${NEW_ZIP}`)],
    ['un'.concat(' altra cartella'), tokenEvent(`altro/${UUID}/${NEW_ZIP}`)],
    ['un DLC', tokenEvent(modUploadPathname(UUID, 'pdlc_extra.dlc'))],
    ['un nome con spazi', tokenEvent(`mod-upload/${UUID}/FS25 Nuova.zip`)],
    ['una sottocartella in più', tokenEvent(`mod-upload/${UUID}/x/${NEW_ZIP}`)],
    ['un percorso che sale', tokenEvent(`mod-upload/${UUID}/../${NEW_ZIP}`)],
    ['un array', []],
    ['testo che non è JSON', 'non json'],
    ['un corpo troppo lungo', JSON.stringify({ x: 'a'.repeat(3000) })],
  ])('con %s risponde 400 INVALID_REQUEST', async (_case, body) => {
    const response = await askToken(body);
    expect(response.status).toBe(400);
    expect((await readError(response)).error).toBe('INVALID_REQUEST');
  });

  it('senza corpo risponde 400', async () => {
    const response = await POST(modRequest('upload-token'));
    expect(response.status).toBe(400);
  });
});

// --- POST /api/mods/upload-forward --------------------------------------------------------------

describe('POST /api/mods/upload-forward: il caso riuscito', () => {
  it('legge il Blob a flusso, lo manda a GIANTS identico, rilegge la pagina e cancella il Blob', async () => {
    const { requests, pageReads } = giantsThat({ pages: [MODS_PAGE, addMod(MODS_PAGE, NEW_ZIP)] });
    const response = await forward();

    expect(response.status).toBe(200);
    const body = (await response.clone().json()) as ModsActionResponse;
    expect(body.checkedAt).toBe(new Date(T0).toISOString());
    const added = body.mods.find((mod) => mod.file === NEW_ZIP);
    expect(added?.active).toBe(false);

    // Una sola richiesta di invio, al form giusto, con la sessione e i byte esatti
    expect(uploads).toHaveLength(1);
    const [sent] = uploads;
    expect(sent?.url.href).toBe('http://giants.invalid:8080/mods.html?lang=en');
    expect(sent?.fileName).toBe(NEW_ZIP);
    expect(sent?.field).toBe('file');
    expect(sent?.contentType).toBe('application/zip');
    expect(sent?.declaredSize).toBe(ZIP.length);
    expect(sent?.bytes.equals(ZIP)).toBe(true);
    expect(sent?.fields).toEqual([['file_upload', 'Upload']]);
    expect(sent?.headers?.get('Cookie')).toBe(`SessionID=${GIANTS_COOKIE}`);
    expect(sent?.headers?.get('Origin')).toBe('http://giants.invalid:8080');

    // Feed, login, pagina prima dell'invio e pagina dopo; nessun altro contatto
    expect(requests.map((r) => `${r.method} ${r.url.pathname}`)).toEqual([
      `GET ${FEED_PATH}`,
      'GET /index.html',
      'GET /mods.html',
      'GET /mods.html',
    ]);
    expect(pageReads()).toHaveLength(2);
    expect(mocks.del).toHaveBeenCalledWith(PATHNAME, deleteOptions());
    expect(mocks.del).toHaveBeenCalledTimes(1);
    // Dopo il contatto con GIANTS parte l'attesa di 60 s
    expect(modCooldownOf(response)).toContain(`Path=${MOD_COOLDOWN.path}`);
    await expectNoSecrets(response);
  });

  it('scrive nel log solo numeri: stato, rimando, peso, secondi e velocità', async () => {
    giantsThat({ pages: [MODS_PAGE, addMod(MODS_PAGE, NEW_ZIP)] });
    await forward();
    const lines = infoLog.mock.calls.map(([line]) => String(line));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      new RegExp(
        `^Zip dal sito: GIANTS ha risposto con lo stato HTTP 303 verso /mods\\.html, x-status -2; ${String(ZIP.length)} byte in \\d+\\.\\d s \\(\\d+\\.\\d MB/s\\)$`,
      ),
    );
  });

  it.each([1, 2, 3, 4])(
    'funziona anche se il Blob arriva a pezzi da %i byte (i primi quattro sono divisi)',
    async (chunk) => {
      setBlob(ZIP, chunk);
      giantsThat({ pages: [MODS_PAGE, addMod(MODS_PAGE, NEW_ZIP)] });
      const response = await forward();
      expect(response.status).toBe(200);
      expect(uploads[0]?.bytes.equals(ZIP)).toBe(true);
    },
  );

  it('il nome si confronta senza distinguere le maiuscole solo per rifiutare; si invia come scritto', async () => {
    giantsThat({ pages: [MODS_PAGE, addMod(MODS_PAGE, NEW_ZIP)] });
    await forward();
    expect(uploads[0]?.fileName).toBe(NEW_ZIP);
  });
});

describe('POST /api/mods/upload-forward: la verifica sulla pagina Mod', () => {
  it('rilegge dopo 3 e 5 s finché il file compare', async () => {
    useFakeTimers();
    const withFile = addMod(MODS_PAGE, NEW_ZIP);
    const { pageReads } = giantsThat({ pages: [MODS_PAGE, MODS_PAGE, MODS_PAGE, withFile] });
    const response = await afterWaiting(forward());
    expect(response.status).toBe(200);
    // Prima dell'invio, subito dopo, dopo 3 s e dopo altri 5 s
    expect(pageReads()).toHaveLength(4);
  });

  it('se il file non compare mai risponde COMMAND_FAILED, con il Blob cancellato e l’attesa aperta', async () => {
    useFakeTimers();
    const { pageReads } = giantsThat({ pages: [MODS_PAGE] });
    const response = await afterWaiting(forward());
    expect(response.status).toBe(502);
    const error = await readError(response);
    expect(error.error).toBe('COMMAND_FAILED');
    expect(error.message).toContain('non compare tra le mod');
    // 1 prima dell'invio e 4 dopo: subito, 3, 5 e 10 s
    expect(pageReads()).toHaveLength(5);
    expect(mocks.del).toHaveBeenCalledTimes(1);
    expect(modCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('se la pagina dopo l’invio non si legge, lo dice', async () => {
    useFakeTimers();
    giantsThat({
      pages: [MODS_PAGE, () => new Response('x', { status: 500 })],
    });
    const response = await afterWaiting(forward());
    expect(response.status).toBe(502);
    expect((await readError(response)).message).toContain('non sono riuscito a rileggere');
  });
});

describe('POST /api/mods/upload-forward: i rifiuti prima di inviare', () => {
  async function expectNothingSent(
    response: Response,
    status: number,
    code: ApiError['error'],
  ): Promise<void> {
    expect(response.status).toBe(status);
    expect((await readError(response)).error).toBe(code);
    expect(mocks.formUpload).not.toHaveBeenCalled();
    // Nulla è cambiato su GIANTS: nessuna attesa di 60 s
    expect(modCooldownOf(response)).toBeUndefined();
    await expectNoSecrets(response);
  }

  it('con la partita accesa nel feed risponde 409, senza leggere né il Blob né GIANTS', async () => {
    const { requests } = giantsThat({ feed: returns(FEED_PLAYING) });
    const response = await forward();
    await expectNothingSent(response, 409, 'STATE_CONFLICT');
    expect(requests.map((r) => r.url.pathname)).toEqual([FEED_PATH]);
    expect(mocks.head).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
    // Il Blob serve a nulla ormai: si cancella lo stesso
    expect(mocks.del).toHaveBeenCalledTimes(1);
  });

  it('con la pagina Mod che dice partita accesa risponde 409', async () => {
    giantsThat({ pages: [setOnline(MODS_PAGE)] });
    const response = await forward();
    await expectNothingSent(response, 409, 'STATE_CONFLICT');
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.del).toHaveBeenCalledTimes(1);
  });

  it.each([SILVER, SILVER.toLowerCase(), SILVER.toUpperCase().replace('.ZIP', '.zip')])(
    'con una mod che ha già il nome «%s» (maiuscole ignorate) risponde 409 e non apre il Blob',
    async (existing) => {
      giantsThat();
      const pathname = modUploadPathname(UUID, existing);
      blobs.set(pathname, ZIP);
      const response = await forward({ pathname });
      await expectNothingSent(response, 409, 'STATE_CONFLICT');
      expect((await readError(response)).message).toContain('è già sul server');
      expect(mocks.get).not.toHaveBeenCalled();
      expect(mocks.del).toHaveBeenCalledWith(pathname, deleteOptions());
    },
  );

  it.each([
    ['vuoto', 0],
    ['sopra il limite', MOD_UPLOAD_MAX_BYTES + 1],
  ])('con un Blob %s risponde 400 senza leggerlo', async (_case, size) => {
    giantsThat();
    headSize = size;
    const response = await forward();
    await expectNothingSent(response, 400, 'INVALID_REQUEST');
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.del).toHaveBeenCalledTimes(1);
  });

  it('con un Blob che pesa esattamente il limite lo accetta e dichiara quel peso', async () => {
    giantsThat({ pages: [MODS_PAGE, addMod(MODS_PAGE, NEW_ZIP)] });
    headSize = MOD_UPLOAD_MAX_BYTES;
    // Il peso letto da `get` (quello vero) deve essere lo stesso di `head`
    mocks.get.mockImplementation(() => Promise.resolve(found(ZIP, 100, MOD_UPLOAD_MAX_BYTES)));
    const response = await forward();
    expect(response.status).toBe(200);
    expect(uploads[0]?.declaredSize).toBe(MOD_UPLOAD_MAX_BYTES);
  });

  it('con un file che non comincia per PK risponde 400, chiude la lettura e non invia nulla', async () => {
    giantsThat();
    // Più lungo di un pezzo: la lettura non è finita, quindi `cancel` arriva davvero al Blob
    setBlob(Buffer.from('questo non è uno zip, è testo. '.repeat(20)));
    const response = await forward();
    await expectNothingSent(response, 400, 'INVALID_REQUEST');
    expect((await readError(response)).message).toContain('non sembra uno zip');
    expect(cancelledStreams).toBe(1);
    expect(mocks.del).toHaveBeenCalledTimes(1);
  });

  it('con un file più corto di quattro byte risponde 400', async () => {
    giantsThat();
    setBlob(Buffer.from([0x50, 0x4b]));
    const response = await forward();
    await expectNothingSent(response, 400, 'INVALID_REQUEST');
  });

  it('con il peso di `get` diverso da quello di `head` risponde 400', async () => {
    giantsThat();
    headSize = ZIP.length + 5;
    const response = await forward();
    await expectNothingSent(response, 400, 'INVALID_REQUEST');
    expect((await readError(response)).message).toContain('non è più disponibile');
  });

  it('con un Blob che non esiste risponde 400 e non contatta GIANTS', async () => {
    const { requests } = giantsThat();
    setBlob(null);
    const response = await forward();
    await expectNothingSent(response, 400, 'INVALID_REQUEST');
    expect((await readError(response)).message).toContain('non è più sul sito');
    expect(requests.map((r) => r.url.pathname)).toEqual([FEED_PATH]);
  });

  it('con il servizio Blob che non risponde dà COMMAND_FAILED, senza il testo dell’errore né il token', async () => {
    giantsThat();
    mocks.head.mockRejectedValue(new Error(`servizio giù, token ${BLOB_TOKEN}`));
    const response = await forward();
    await expectNothingSent(response, 502, 'COMMAND_FAILED');
    expect((await readError(response)).message).toContain('Nessun file inviato');
  });
});

describe('POST /api/mods/upload-forward: richieste non valide e protezioni', () => {
  async function expectUntouched(response: Response, status: number, code: ApiError['error']) {
    expect(response.status).toBe(status);
    expect((await readError(response)).error).toBe(code);
    expect(mocks.formUpload).not.toHaveBeenCalled();
    expect(mocks.head).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.del).not.toHaveBeenCalled();
  }

  it.each([
    ['un percorso fuori dalla cartella', { pathname: `altro/${UUID}/${NEW_ZIP}` }],
    ['un percorso di un altro file del Blob', { pathname: 'foto/gatto.png' }],
    ['un percorso che sale', { pathname: `mod-upload/${UUID}/../../x.zip` }],
    ['un campo in più', { pathname: PATHNAME, altro: 1 }],
    ['senza percorso', {}],
    ['un percorso non testo', { pathname: 5 }],
    ['un array', [PATHNAME]],
    ['testo che non è JSON', 'non json'],
  ])(
    'con %s risponde 400 e non tocca né GIANTS né il Blob (nemmeno per cancellarlo)',
    async (_case, body) => {
      const { fetch } = giantsThat();
      const response = await forward(body);
      await expectUntouched(response, 400, 'INVALID_REQUEST');
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['senza sessione', { session: false }, 401, 'UNAUTHENTICATED'],
    ['da un altro indirizzo', { origin: 'https://altro.example' }, 403, 'FORBIDDEN_ORIGIN'],
    ['senza Origin', { origin: null }, 403, 'FORBIDDEN_ORIGIN'],
  ] as const)('%s risponde %i e non tocca nulla', async (_case, options, status, code) => {
    const { fetch } = giantsThat();
    const response = await forward({ pathname: PATHNAME }, options);
    await expectUntouched(response, status, code);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['preview', 'development', ''])(
    'con VERCEL_ENV=«%s» risponde 403 COMMANDS_DISABLED e non tocca nulla',
    async (env) => {
      vi.stubEnv('VERCEL_ENV', env);
      const { fetch } = giantsThat();
      await expectUntouched(await forward(), 403, 'COMMANDS_DISABLED');
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it('con il metodo GET risponde 405', async () => {
    const response = await GET(modRequest('upload-forward', { method: 'GET' }));
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('POST');
  });

  it('senza BLOB_READ_WRITE_TOKEN risponde 503 UPLOAD_NOT_CONFIGURED e non tocca nulla', async () => {
    vi.stubEnv('BLOB_READ_WRITE_TOKEN', '');
    const { fetch } = giantsThat();
    await expectUntouched(await forward(), 503, 'UPLOAD_NOT_CONFIGURED');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('con l’attesa di 60 s ancora aperta risponde 429 senza contattare GIANTS, e cancella il Blob', async () => {
    const { fetch } = giantsThat();
    const cookie = cooldownCookie(SECRET, T0 - 10_000, MOD_COOLDOWN).split(';')[0] ?? '';
    const response = await forward({ pathname: PATHNAME }, { cookies: [cookie] });
    expect(response.status).toBe(429);
    const error = await readError(response);
    expect(error.error).toBe('COOLDOWN');
    expect(error.retryAfterSec).toBe(50);
    expect(fetch).not.toHaveBeenCalled();
    expect(mocks.head).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
    // Lo zip non serve più: per riprovare il browser lo ricarica con un altro percorso
    expect(mocks.del).toHaveBeenCalledTimes(1);
    expect(mocks.del).toHaveBeenCalledWith(PATHNAME, deleteOptions());
  });

  it('con l’attesa aperta un percorso non ammesso non fa cancellare nulla', async () => {
    const cookie = cooldownCookie(SECRET, T0 - 10_000, MOD_COOLDOWN).split(';')[0] ?? '';
    const response = await forward({ pathname: 'foto/gatto.png' }, { cookies: [cookie] });
    await expectUntouched(response, 400, 'INVALID_REQUEST');
  });
});

describe('POST /api/mods/upload-forward: gli errori di GIANTS', () => {
  it('con il login rifiutato dà GIANTS_LOGIN_FAILED, cancella il Blob e apre l’attesa', async () => {
    giantsThat({ login: () => new Response('x', { status: 401 }) });
    const response = await forward();
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('GIANTS_LOGIN_FAILED');
    expect(mocks.formUpload).not.toHaveBeenCalled();
    expect(mocks.del).toHaveBeenCalledTimes(1);
    expect(modCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('con GIANTS irraggiungibile prima dell’invio dice «nessuna modifica fatta»', async () => {
    giantsThat({ login: networkFailure });
    const response = await forward();
    expect(response.status).toBe(502);
    const error = await readError(response);
    expect(error.error).toBe('COMMAND_FAILED');
    expect(error.message).toContain('nessuna modifica fatta');
    expect(mocks.formUpload).not.toHaveBeenCalled();
    await expectNoSecrets(response);
  });

  it('con un errore di rete durante l’invio non dice «nessuna modifica» e chiude la lettura del Blob', async () => {
    giantsThat();
    mocks.formUpload.mockImplementation((_url, init) => {
      // Legge un pezzo e poi la connessione cade
      const reader = init.file.content[Symbol.asyncIterator]();
      return reader.next().then(() => {
        throw new TypeError('socket hang up', {
          cause: Object.assign(new Error('x'), { code: 'ECONNRESET' }),
        });
      });
    });
    const response = await forward();
    expect(response.status).toBe(502);
    const error = await readError(response);
    expect(error.error).toBe('COMMAND_FAILED');
    expect(error.message).toContain('potrebbe non essere stata eseguita');
    expect(cancelledStreams).toBe(1);
    expect(mocks.del).toHaveBeenCalledTimes(1);
    expect(modCooldownOf(response)).toBeDefined();
    await expectNoSecrets(response);
  });

  it('con uno stato 500 di GIANTS all’invio dà COMMAND_FAILED e non riprova', async () => {
    giantsThat();
    mocks.formUpload.mockImplementation(async (_url, init) => {
      for await (const chunk of init.file.content) void chunk;
      return new Response(`errore ${GIANTS_COOKIE}`, { status: 500 });
    });
    const response = await forward();
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('COMMAND_FAILED');
    expect(mocks.formUpload).toHaveBeenCalledTimes(1);
    await expectNoSecrets(response);
  });

  it('con la sessione rifiutata all’invio (401) dà GIANTS_LOGIN_FAILED', async () => {
    giantsThat();
    mocks.formUpload.mockResolvedValue(new Response('x', { status: 401 }));
    const response = await forward();
    expect((await readError(response)).error).toBe('GIANTS_LOGIN_FAILED');
  });
});

describe('POST /api/mods/upload-forward: il tempo', () => {
  it('l’invio ha il tempo che resta dei 260 s dall’inizio, e allo scadere dà TIMEOUT', async () => {
    useFakeTimers();
    // Login e pagina Mod ne usano 20
    giantsThat({
      pages: [
        () => {
          vi.setSystemTime(T0 + 20_000);
          return new Response(MODS_PAGE);
        },
      ],
    });
    let aborted = false;
    mocks.formUpload.mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            aborted = true;
            reject(init.signal?.reason);
          });
        }),
    );
    const pending = forward();
    // A 259 s dall'inizio non è ancora scaduto: 20 s sono già passati, restano 240 s
    await vi.advanceTimersByTimeAsync(239_000);
    expect(aborted).toBe(false);
    const response = await afterWaiting(pending, 2000);
    expect(aborted).toBe(true);
    expect(response.status).toBe(504);
    const error = await readError(response);
    expect(error.error).toBe('TIMEOUT');
    expect(error.message).toContain('potrebbe essere stata eseguita lo stesso');
    expect(mocks.del).toHaveBeenCalledTimes(1);
    expect(cancelledStreams).toBe(1);
    expect(modCooldownOf(response)).toBeDefined();
  });

  it('se login e pagina Mod hanno già consumato quasi tutto il tempo, non invia nulla', async () => {
    useFakeTimers();
    const used = UPLOAD_BUDGET_MS - 59_000;
    giantsThat({
      pages: [
        () => {
          vi.setSystemTime(T0 + used);
          return new Response(MODS_PAGE);
        },
      ],
    });
    const response = await forward();
    expect(response.status).toBe(504);
    expect((await readError(response)).error).toBe('TIMEOUT');
    expect(mocks.formUpload).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalled();
    expect(mocks.del).toHaveBeenCalledTimes(1);
    // GIANTS è stato contattato: l'attesa parte
    expect(modCooldownOf(response)).toBeDefined();
  });
});

describe('POST /api/mods/upload-forward: la verifica resta nei 300 s della funzione', () => {
  /** L'invio finisce a `sentMs` dall'inizio e da lì ogni lettura della pagina Mod dura `pageMs`; il file non compare. */
  async function forwardWithSlowGiants(sentMs: number, pageMs: number) {
    useFakeTimers();
    const slowPage: Reply = () =>
      new Promise((resolve) => {
        setTimeout(() => resolve(new Response(MODS_PAGE)), pageMs);
      });
    const { pageReads } = giantsThat({ pages: [MODS_PAGE, slowPage] });
    mocks.formUpload.mockImplementation(async (url, init) => {
      const response = await upload303(url, init);
      vi.setSystemTime(T0 + sentMs);
      return response;
    });
    let deletedMs = 0;
    mocks.del.mockImplementation(() => {
      deletedMs = Date.now() - T0;
      return Promise.resolve();
    });
    const response = await afterWaiting(forward());
    return { response, deletedMs, reads: pageReads().length - 1 };
  }

  it.each([
    ['pagine da 10 s', 255_000, 10_000],
    ['pagine da 10 s e tutti i 260 s dell’invio usati', 260_000, 10_000],
    ['pagine che arrivano appena prima del loro limite', 259_000, 24_000],
  ])('%s: risponde e cancella il Blob entro 290 s', async (_case, sentMs, pageMs) => {
    const { response, deletedMs, reads } = await forwardWithSlowGiants(sentMs, pageMs);
    expect(reads).toBeGreaterThanOrEqual(1);
    expect(deletedMs).toBeGreaterThan(sentMs);
    expect(deletedMs).toBeLessThanOrEqual(290_000);
    expect(response.status).toBe(502);
    expect((await readError(response)).message).toContain('non compare tra le mod');
  });

  it('con un invio breve fa tutte e quattro le letture anche se sono lente', async () => {
    const { reads } = await forwardWithSlowGiants(60_000, 10_000);
    expect(reads).toBe(4);
  });
});

describe('POST /api/mods/upload-forward: il Blob si cancella sempre', () => {
  it('anche se la cancellazione fallisce: la risposta resta quella dell’invio e il log non ha il token', async () => {
    giantsThat({ pages: [MODS_PAGE, addMod(MODS_PAGE, NEW_ZIP)] });
    mocks.del.mockRejectedValue(new Error(`non riesco, token ${BLOB_TOKEN}`));
    const response = await forward();
    expect(response.status).toBe(200);
    const logs = JSON.stringify(errorLog.mock.calls);
    expect(logs).toContain('Blob non cancellato');
    expect(logs).not.toContain(BLOB_TOKEN);
    await expectNoSecrets(response);
  });

  it('se `head` lancia subito risponde 502 e cancella il Blob', async () => {
    giantsThat();
    mocks.head.mockImplementation(() => {
      throw new RangeError('errore imprevisto');
    });
    const response = await forward();
    expect(response.status).toBe(502);
    expect(mocks.del).toHaveBeenCalledTimes(1);
  });
});

describe('le altre rotte', () => {
  it.each(['upload', 'upload-altro', 'upload-token-x'])(
    '/api/mods/%s risponde 404',
    async (route) => {
      const { fetch } = giantsThat();
      const response = await POST(modRequest(route, { body: {} }));
      expect(response.status).toBe(404);
      expect(fetch).not.toHaveBeenCalled();
    },
  );
});
