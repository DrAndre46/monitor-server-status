// Integrazione di GET /api/map (T-14; 02-design.md §3.2, §7; R-12, P-04; D-62).
// fetch è sempre finto: nessun contatto con il feed né con il server di gioco (P-03).
// Gli indirizzi finti usano `.invalid`, un dominio che per standard non esiste mai (RFC 2606).
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { ApiError } from '../../shared/api-types';
import { SESSION_COOKIE_NAME, createSessionToken } from '../../server/auth/session';
import { FEED_TIMEOUT_MS, MAP_MAX_BYTES } from '../../server/sources/feed';
import { itemAt } from '../support/item-at';

const USER = 'utente-finto';
const SECRET = 'segreto-finto-della-sessione-0123456789';
const ENV: Record<string, string> = {
  GIANTS_BASE_URL: 'http://giants.invalid:8080',
  FEED_TOKEN: 'codice-finto-del-feed',
  GIANTS_WEB_USER: 'admin-finto',
  GIANTS_WEB_PASSWORD: 'password-admin-finta',
  GAME_HOST: 'game.invalid',
  GAME_PORT: '12345',
  AUTH_USER: USER,
  AUTH_PASSWORD: 'password-finta-non-usata-da-map',
  SESSION_SECRET: SECRET,
  SERVER_TIMEZONE: 'Europe/Berlin',
};
// Nessuno di questi valori deve uscire nel corpo, negli header o nei log (P-04)
const SECRETS = [
  'codice-finto-del-feed',
  'giants.invalid',
  'game.invalid',
  'admin-finto',
  'password-admin-finta',
  SECRET,
  'code=',
];

// Inizio di un JPG vero (FF D8, marcatore JFIF) e fine immagine (FF D9): bastano alla firma
const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9,
]);
const OTHER_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x43, 0xff, 0xd9]);
const CACHE_MS = 300_000;

type Handler = (request: Request) => Promise<Response>;

/** Carica l'handler da zero, così ogni test parte con la cache in memoria vuota. */
async function loadHandler(): Promise<Handler> {
  vi.resetModules();
  return (await import('../../api/map')).GET;
}

function mapRequest(withSession = true): Request {
  const headers = new Headers();
  if (withSession) {
    headers.set('cookie', `${SESSION_COOKIE_NAME}=${createSessionToken(USER, SECRET)}`);
  }
  return new Request('https://sito.example/api/map', { headers });
}

type FetchImpl = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function feedThat(impl: FetchImpl) {
  const fetch = vi.fn<typeof globalThis.fetch>(impl);
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

/** Ogni chiamata restituisce la risposta successiva della lista (l'ultima si ripete). */
function feedAnswers(...answers: (() => Response)[]) {
  let index = 0;
  return feedThat(async () => itemAt(answers, Math.min(index++, answers.length - 1))());
}

const jpegAnswer =
  (bytes: Uint8Array<ArrayBuffer> = JPEG, init?: ResponseInit) =>
  () =>
    new Response(bytes, init);

let errorLog: MockInstance<typeof console.error>;

/** Corpo, header e log degli errori non devono contenere nessun valore segreto (P-04). */
async function expectNoSecrets(response: Response): Promise<void> {
  const text =
    (await response.clone().text()) +
    JSON.stringify([...response.headers]) +
    JSON.stringify(errorLog.mock.calls);
  for (const secret of SECRETS) expect(text).not.toContain(secret);
}

async function expectBytes(response: Response, bytes: Uint8Array): Promise<void> {
  expect(response.status).toBe(200);
  expect(new Uint8Array(await response.clone().arrayBuffer())).toEqual(bytes);
}

async function expectFeedUnavailable(response: Response): Promise<void> {
  expect(response.status).toBe(502);
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  const body = (await response.clone().json()) as ApiError;
  expect(body).toEqual({
    error: 'FEED_UNAVAILABLE',
    message: 'Il feed del server non è raggiungibile.',
  });
  await expectNoSecrets(response);
}

beforeEach(() => {
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// --- Test ---------------------------------------------------------------------------------------

describe('GET /api/map: accesso e configurazione', () => {
  it('senza sessione risponde 401 e non contatta il feed (P-05)', async () => {
    const GET = await loadHandler();
    const fetch = feedAnswers(jpegAnswer());
    const response = await GET(mapRequest(false));

    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(((await response.json()) as ApiError).error).toBe('UNAUTHENTICATED');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('con una variabile mancante risponde 500 e la nomina solo nei log (§4.4)', async () => {
    const GET = await loadHandler();
    vi.stubEnv('FEED_TOKEN', '');
    const fetch = feedAnswers(jpegAnswer());
    const response = await GET(mapRequest());

    expect(response.status).toBe(500);
    expect(((await response.clone().json()) as ApiError).error).toBe('INTERNAL');
    expect(await response.clone().text()).not.toContain('FEED_TOKEN');
    expect(JSON.stringify(errorLog.mock.calls)).toContain('FEED_TOKEN');
    expect(fetch).not.toHaveBeenCalled();
    await expectNoSecrets(response);
  });
});

describe('GET /api/map: immagine', () => {
  it('restituisce il JPG con la cache del browser di 300 s e gli header di sicurezza', async () => {
    const GET = await loadHandler();
    feedAnswers(jpegAnswer());
    const response = await GET(mapRequest());

    await expectBytes(response, JPEG);
    expect(response.headers.get('Content-Type')).toBe('image/jpeg');
    expect(response.headers.get('Cache-Control')).toBe('private, max-age=300');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    await expectNoSecrets(response);
  });

  it("chiede l'immagine al feed con il codice, che però non esce mai dalla risposta", async () => {
    const GET = await loadHandler();
    const fetch = feedAnswers(jpegAnswer());
    const response = await GET(mapRequest());

    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.origin).toBe('http://giants.invalid:8080');
    expect(url.pathname).toBe('/feed/dedicated-server-stats-map.jpg');
    expect(url.searchParams.get('code')).toBe('codice-finto-del-feed');
    await expectNoSecrets(response);
  });

  it('risponde image/jpeg anche se il server GIANTS dichiara un altro tipo', async () => {
    const GET = await loadHandler();
    const headers = { 'Content-Type': 'text/html', 'Set-Cookie': 'giants=codice-finto-del-feed' };
    feedAnswers(jpegAnswer(JPEG, { headers }));
    const response = await GET(mapRequest());

    await expectBytes(response, JPEG);
    expect(response.headers.get('Content-Type')).toBe('image/jpeg');
    expect(response.headers.get('Set-Cookie')).toBeNull();
    await expectNoSecrets(response);
  });
});

describe('GET /api/map: cache in memoria di 300 s (§7)', () => {
  it('entro 300 s riusa la stessa immagine senza richiamare il feed', async () => {
    vi.useFakeTimers({ now: new Date('2026-11-04T12:00:00Z') });
    const GET = await loadHandler();
    const fetch = feedAnswers(jpegAnswer(JPEG), jpegAnswer(OTHER_JPEG));

    await expectBytes(await GET(mapRequest()), JPEG);
    vi.advanceTimersByTime(CACHE_MS - 1);
    const response = await GET(mapRequest());

    await expectBytes(response, JPEG);
    expect(response.headers.get('Cache-Control')).toBe('private, max-age=300');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("dopo 300 s richiede l'immagine al feed", async () => {
    vi.useFakeTimers({ now: new Date('2026-11-04T12:00:00Z') });
    const GET = await loadHandler();
    const fetch = feedAnswers(jpegAnswer(JPEG), jpegAnswer(OTHER_JPEG));

    await GET(mapRequest());
    vi.advanceTimersByTime(CACHE_MS);

    await expectBytes(await GET(mapRequest()), OTHER_JPEG);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('non tiene gli errori: dopo un errore la richiesta successiva riprova il feed', async () => {
    const GET = await loadHandler();
    const fetch = feedAnswers(() => new Response(null, { status: 503 }), jpegAnswer());

    await expectFeedUnavailable(await GET(mapRequest()));
    await expectBytes(await GET(mapRequest()), JPEG);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("non usa un'immagine scaduta se il feed ora non risponde", async () => {
    vi.useFakeTimers({ now: new Date('2026-11-04T12:00:00Z') });
    const GET = await loadHandler();
    feedAnswers(jpegAnswer(), () => new Response(null, { status: 503 }));

    await GET(mapRequest());
    vi.advanceTimersByTime(CACHE_MS);

    await expectFeedUnavailable(await GET(mapRequest()));
  });

  it("controlla la sessione anche quando l'immagine è già in memoria", async () => {
    const GET = await loadHandler();
    feedAnswers(jpegAnswer());

    await expectBytes(await GET(mapRequest()), JPEG);
    const response = await GET(mapRequest(false));

    expect(response.status).toBe(401);
    expect(response.headers.get('Content-Type')).not.toBe('image/jpeg');
  });
});

describe('GET /api/map: errori del feed → 502 FEED_UNAVAILABLE (§3.2)', () => {
  it.each<[string, () => Response]>([
    ['stato HTTP 500', () => new Response('errore', { status: 500 })],
    [
      'reindirizzamento',
      () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'http://altro.invalid/?code=codice-finto-del-feed' },
        }),
    ],
    ['pagina HTML con stato 200', () => new Response('<html>code=codice-finto-del-feed</html>')],
    [
      'risposta oltre 4 MB',
      () => new Response(null, { headers: { 'Content-Length': String(MAP_MAX_BYTES + 1) } }),
    ],
  ])('%s', async (_name, answer) => {
    const GET = await loadHandler();
    feedAnswers(answer);
    await expectFeedUnavailable(await GET(mapRequest()));
    // Il dettaglio resta nei log di Vercel, senza indirizzo né codice
    expect(String(errorLog.mock.calls[0]?.[0])).toMatch(/^Mappa: /);
  });

  it('errore di rete, anche se il messaggio originale contiene indirizzo e codice', async () => {
    const GET = await loadHandler();
    const cause = Object.assign(
      new Error('connect ECONNREFUSED http://giants.invalid:8080/?code=codice-finto-del-feed'),
      { code: 'ECONNREFUSED' },
    );
    feedThat(async () => {
      throw new TypeError('fetch failed', { cause });
    });
    await expectFeedUnavailable(await GET(mapRequest()));
  });

  it('nessuna risposta entro 5 s', async () => {
    vi.useFakeTimers();
    const GET = await loadHandler();
    feedThat(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('annullata')));
        }),
    );
    const pending = GET(mapRequest());
    await vi.advanceTimersByTimeAsync(FEED_TIMEOUT_MS);
    await expectFeedUnavailable(await pending);
  });
});
