import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseFeed } from '../../core/feed/parse-feed';
import { parseSavegame } from '../../core/savegame/parse-savegame';
import {
  FEED_MAX_BYTES,
  FEED_TIMEOUT_MS,
  FeedError,
  MAP_MAX_BYTES,
  fetchFeed,
  fetchMap,
  fetchSavegame,
  type FeedErrorReason,
} from '../../server/sources/feed';

// Valori finti: nessun dato reale, nessuna rete (P-03, P-04). Il fetch è sempre finto.
const CONFIG = {
  giantsBaseUrl: 'http://giants.example.test:8080',
  feedToken: 'token-finto-0123',
};
const SECRETS = ['token-finto-0123', 'giants.example.test', '8080', 'code='];

const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
// Byte esatti del fixture, BOM iniziale compreso, come li manderebbe il server
const FEED_BYTES = readFileSync(join(fixtures, 'feed-acceso.xml'));
// Come sopra: il salvataggio ha il BOM e fine riga CRLF
const SAVEGAME_BYTES = readFileSync(join(fixtures, 'careerSavegame.xml'));

type FetchImpl = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function fakeFetch(impl: FetchImpl) {
  return vi.fn<typeof fetch>(impl);
}

/** Orologio finto: ogni chiamata restituisce il valore successivo della lista. */
function clock(...times: number[]) {
  let index = 0;
  return vi.fn(() => times[Math.min(index++, times.length - 1)] ?? 0);
}

/** fetch che non risponde mai: si sblocca solo quando il segnale viene annullato. */
function hangingFetch() {
  return fakeFetch(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal;
        if (signal) signal.addEventListener('abort', () => reject(signal.reason));
      }),
  );
}

interface BodyOptions {
  /** Il segnale della richiesta: quando scatta, il corpo si interrompe come in fetch. */
  signal?: AbortSignal | null;
  /** Chiude il corpo dopo i pezzi; altrimenti resta aperto. */
  close?: boolean;
  /** Chiamata quando chi legge chiude il corpo senza leggerlo tutto. */
  onCancel?: () => void;
}

/** Corpo che invia `chunks` e poi, se non è chiuso, resta aperto finché il segnale non scatta. */
function streamingBody(chunks: Uint8Array[], options: BodyOptions = {}) {
  const { signal, close = false, onCancel } = options;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      if (close) controller.close();
      if (signal) signal.addEventListener('abort', () => controller.error(signal.reason));
    },
    cancel: () => onCancel?.(),
  });
}

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

async function feedError(promise: Promise<unknown>): Promise<FeedError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof FeedError) return error;
    throw error;
  }
  throw new Error('la lettura doveva lanciare FeedError');
}

/** Nessun segreto in nessuna forma dell'errore: messaggio, stack, proprietà e `cause` (P-04). */
function expectNoSecrets(error: FeedError): void {
  const forms = [
    error.message,
    error.stack ?? '',
    inspect(error, { depth: 5 }),
    JSON.stringify(error),
  ];
  for (const form of forms) for (const secret of SECRETS) expect(form).not.toContain(secret);
  expect(error.cause).toBeUndefined();
}

async function expectFeedError(
  promise: Promise<unknown>,
  reason: FeedErrorReason,
): Promise<FeedError> {
  const error = await feedError(promise);
  expect(error.reason).toBe(reason);
  expectNoSecrets(error);
  return error;
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('fetchFeed: lettura riuscita', () => {
  it('chiede il feed con il codice e restituisce il testo, che parseFeed legge', async () => {
    const fetch = fakeFetch(async () => new Response(FEED_BYTES, { status: 200 }));
    const result = await fetchFeed(CONFIG, { fetch });

    const [input] = fetch.mock.calls[0] ?? [];
    const url = new URL(String(input));
    expect(url.origin).toBe('http://giants.example.test:8080');
    expect(url.pathname).toBe('/feed/dedicated-server-stats.xml');
    expect(url.searchParams.get('code')).toBe('token-finto-0123');
    expect([...url.searchParams.keys()]).toEqual(['code']);

    expect(result.xml.startsWith('﻿')).toBe(true); // il BOM resta, come lo manda il server
    const feed = parseFeed(result.xml);
    expect(feed.server?.slotsTotal).toBe(8);
    expect(feed.mods).toHaveLength(1001);
  });

  it("codifica il codice nell'indirizzo, anche con caratteri speciali", async () => {
    const fetch = fakeFetch(async () => new Response('<Server/>'));
    await fetchFeed({ ...CONFIG, feedToken: 'a&b=c d' }, { fetch });
    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.searchParams.get('code')).toBe('a&b=c d');
    expect([...url.searchParams.keys()]).toEqual(['code']);
  });

  it('non segue i reindirizzamenti e passa un segnale per il timeout', async () => {
    const fetch = fakeFetch(async () => new Response('<Server/>'));
    await fetchFeed(CONFIG, { fetch });
    const init = fetch.mock.calls[0]?.[1];
    expect(init?.redirect).toBe('manual');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('misura il tempo fino alle intestazioni, non il download (D-53)', async () => {
    const now = clock(1000, 1042, 9999);
    const fetch = fakeFetch(async () => new Response('<Server/>'));
    const result = await fetchFeed(CONFIG, { fetch, now });
    expect(result.responseMs).toBe(42);
    expect(now).toHaveBeenCalledTimes(2);
  });

  it('non conta il tempo che passa mentre il corpo si scarica (D-53)', async () => {
    let time = 0;
    // highWaterMark 0: `pull` scatta solo quando qualcuno legge il corpo, cioè dopo le intestazioni
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          time += 500; // il download dura 500 ms
          controller.enqueue(encode('<Server/>'));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const fetch = fakeFetch(async () => {
      time += 30; // le intestazioni arrivano dopo 30 ms
      return new Response(body);
    });
    const result = await fetchFeed(CONFIG, { fetch, now: () => time });
    expect(result.responseMs).toBe(30);
    expect(result.xml).toBe('<Server/>');
    expect(time).toBe(530); // il corpo è stato davvero letto dopo la misura
  });

  it('accetta un corpo diviso in più pezzi, anche a metà di un carattere', async () => {
    const bytes = encode('<Server name="Città"/>');
    const split = bytes.indexOf(0xc3) + 1; // taglia la "à" (2 byte) a metà
    const body = streamingBody([bytes.slice(0, split), bytes.slice(split)], { close: true });
    const fetch = fakeFetch(async () => new Response(body));
    expect((await fetchFeed(CONFIG, { fetch })).xml).toBe('<Server name="Città"/>');
  });

  it('restituisce un testo vuoto se la risposta non ha corpo', async () => {
    const fetch = fakeFetch(async () => new Response(null, { status: 200 }));
    expect((await fetchFeed(CONFIG, { fetch })).xml).toBe('');
  });

  it('usa il fetch globale se non ne riceve uno', async () => {
    const fetch = fakeFetch(async () => new Response('<Server/>'));
    vi.stubGlobal('fetch', fetch);
    await fetchFeed(CONFIG);
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe('fetchFeed: timeout di 5 s', () => {
  it('vale 5 s', () => {
    expect(FEED_TIMEOUT_MS).toBe(5000);
  });

  it('interrompe la richiesta senza risposta allo scadere dei 5 s, non prima', async () => {
    vi.useFakeTimers();
    const fetch = hangingFetch();
    let settled = false;
    const promise = fetchFeed(CONFIG, { fetch }).finally(() => (settled = true));
    const result = expectFeedError(promise, 'TIMEOUT');

    await vi.advanceTimersByTimeAsync(FEED_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await result;
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it('vale anche per il download: un corpo che non finisce è un timeout', async () => {
    vi.useFakeTimers();
    const fetch = fakeFetch(
      async (_input, init) =>
        new Response(streamingBody([encode('<Server')], { signal: init?.signal })),
    );
    const result = expectFeedError(fetchFeed(CONFIG, { fetch }), 'TIMEOUT');
    await vi.advanceTimersByTimeAsync(FEED_TIMEOUT_MS);
    await result;
  });

  it('accetta un timeout diverso, per i test di chi lo usa', async () => {
    vi.useFakeTimers();
    const result = expectFeedError(
      fetchFeed(CONFIG, { fetch: hangingFetch(), timeoutMs: 100 }),
      'TIMEOUT',
    );
    await vi.advanceTimersByTimeAsync(100);
    await result;
  });

  it('ferma il timer quando la lettura finisce, così non resta niente in sospeso', async () => {
    vi.useFakeTimers();
    await fetchFeed(CONFIG, { fetch: fakeFetch(async () => new Response('<Server/>')) });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('fetchFeed: errori tipizzati senza segreti', () => {
  it('trasforma un errore di rete in NETWORK con il solo codice, senza il messaggio originale', async () => {
    // Come fetch di Node: TypeError con la causa che riporta indirizzo e porta
    const cause = Object.assign(
      new Error(
        'connect ECONNREFUSED giants.example.test:8080 http://giants.example.test:8080/feed/dedicated-server-stats.xml?code=token-finto-0123',
      ),
      { code: 'ECONNREFUSED' },
    );
    const fetch = fakeFetch(async () => {
      throw new TypeError('fetch failed', { cause });
    });
    const error = await expectFeedError(fetchFeed(CONFIG, { fetch }), 'NETWORK');
    expect(error.code).toBe('ECONNREFUSED');
    expect(error.message).toBe('Feed non raggiungibile: errore di rete (ECONNREFUSED)');
  });

  it('scarta un codice che non ha la forma di un codice di Node', async () => {
    const cause = Object.assign(new Error('x'), { code: 'giants.example.test:8080' });
    const fetch = fakeFetch(async () => {
      throw new TypeError('fetch failed', { cause });
    });
    const error = await expectFeedError(fetchFeed(CONFIG, { fetch }), 'NETWORK');
    expect(error.code).toBeNull();
    expect(error.message).toBe('Feed non raggiungibile: errore di rete');
  });

  it('trasforma anche un errore lanciato subito, o che non è un Error, in NETWORK', async () => {
    // Senza async: l'eccezione esce subito dalla chiamata, non da una promise rifiutata
    const throwing = vi.fn<typeof fetch>(() => {
      throw 'http://giants.example.test:8080/?code=token-finto-0123';
    });
    await expectFeedError(fetchFeed(CONFIG, { fetch: throwing }), 'NETWORK');
  });

  it.each([401, 403, 404, 500, 503])(
    'segnala lo stato HTTP %i e chiude il corpo',
    async (status) => {
      const onCancel = vi.fn();
      const body = streamingBody([encode('pagina di errore')], { onCancel });
      const fetch = fakeFetch(async () => new Response(body, { status }));
      const error = await expectFeedError(fetchFeed(CONFIG, { fetch }), 'HTTP_STATUS');
      expect(error.status).toBe(status);
      expect(error.message).toBe(`Il feed ha risposto con lo stato HTTP ${String(status)}`);
      expect(onCancel).toHaveBeenCalledOnce();
    },
  );

  it.each([301, 302, 307, 308])('non segue il reindirizzamento %i', async (status) => {
    const headers = { Location: 'http://altro.example.test/feed?code=token-finto-0123' };
    const fetch = fakeFetch(async () => new Response(null, { status, headers }));
    const error = await expectFeedError(fetchFeed(CONFIG, { fetch }), 'REDIRECT');
    expect(error.status).toBe(status);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('riconosce anche la forma dei browser, opaqueredirect con stato 0', async () => {
    // Una Response vera con i soli campi che cambiano: in Node fetch non la produce mai così
    const redirect = Object.defineProperties(new Response(null), {
      ok: { value: false },
      status: { value: 0 },
      type: { value: 'opaqueredirect' },
    });
    const error = await expectFeedError(
      fetchFeed(CONFIG, { fetch: fakeFetch(async () => redirect) }),
      'REDIRECT',
    );
    expect(error.status).toBe(0);
  });
});

describe('fetchFeed: limite di 8 MB', () => {
  it('vale 8 MB', () => {
    expect(FEED_MAX_BYTES).toBe(8 * 1024 * 1024);
  });

  it('rifiuta subito una risposta che dichiara più di 8 MB e chiude il corpo', async () => {
    const onCancel = vi.fn();
    const body = streamingBody([encode('<Server')], { onCancel });
    const headers = { 'Content-Length': String(FEED_MAX_BYTES + 1) };
    const fetch = fakeFetch(async () => new Response(body, { headers }));
    await expectFeedError(fetchFeed(CONFIG, { fetch }), 'TOO_LARGE');
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('si ferma appena il corpo supera 8 MB, anche senza Content-Length', async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(0x20);
    let sent = 0;
    const onCancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent++;
        controller.enqueue(chunk); // non finisce mai: senza il limite il test non terminerebbe
      },
      cancel: onCancel,
    });
    const fetch = fakeFetch(async () => new Response(body));
    await expectFeedError(fetchFeed(CONFIG, { fetch }), 'TOO_LARGE');
    expect(sent).toBeLessThanOrEqual(10);
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('accetta una risposta di 8 MB esatti', async () => {
    const body = new Uint8Array(FEED_MAX_BYTES).fill(0x20);
    const fetch = fakeFetch(async () => new Response(body));
    expect((await fetchFeed(CONFIG, { fetch })).xml).toHaveLength(FEED_MAX_BYTES);
  });
});

// --- Immagine della mappa (T-14, D-62) ----------------------------------------------------------

// Inizio di un JPG vero (FF D8, marcatore JFIF) e fine immagine (FF D9): bastano alla firma
const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9,
]);

/** Un JPG di `size` byte: la firma all'inizio, poi zeri. */
function jpegOfSize(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  bytes.set(JPEG.subarray(0, 3));
  return bytes;
}

describe('fetchMap: lettura riuscita', () => {
  it('chiede la mappa con il codice, la qualità e la dimensione di R-12 e restituisce i byte', async () => {
    const fetch = fakeFetch(async () => new Response(JPEG));
    const bytes = await fetchMap(CONFIG, { fetch });

    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.origin).toBe('http://giants.example.test:8080');
    expect(url.pathname).toBe('/feed/dedicated-server-stats-map.jpg');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      code: 'token-finto-0123',
      quality: '60',
      size: '512',
    });
    expect(bytes).toEqual(JPEG);
  });

  it('come il feed non segue i reindirizzamenti e passa un segnale per il timeout', async () => {
    const fetch = fakeFetch(async () => new Response(JPEG));
    await fetchMap(CONFIG, { fetch });
    const init = fetch.mock.calls[0]?.[1];
    expect(init?.redirect).toBe('manual');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('rimette insieme un JPG arrivato in più pezzi', async () => {
    const body = streamingBody([JPEG.slice(0, 2), JPEG.slice(2)], { close: true });
    const fetch = fakeFetch(async () => new Response(body));
    expect(await fetchMap(CONFIG, { fetch })).toEqual(JPEG);
  });

  it('usa il fetch globale se non ne riceve uno', async () => {
    const fetch = fakeFetch(async () => new Response(JPEG));
    vi.stubGlobal('fetch', fetch);
    await fetchMap(CONFIG);
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe('fetchMap: errori tipizzati senza segreti', () => {
  it('interrompe la richiesta senza risposta allo scadere dei 5 s, come il feed', async () => {
    vi.useFakeTimers();
    const fetch = hangingFetch();
    let settled = false;
    const promise = fetchMap(CONFIG, { fetch }).finally(() => (settled = true));
    const result = expectFeedError(promise, 'TIMEOUT');

    await vi.advanceTimersByTimeAsync(FEED_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await result;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('trasforma un errore di rete in NETWORK, senza indirizzo né codice del feed', async () => {
    const cause = Object.assign(
      new Error(
        'connect ECONNREFUSED http://giants.example.test:8080/feed/dedicated-server-stats-map.jpg?code=token-finto-0123',
      ),
      { code: 'ECONNREFUSED' },
    );
    const fetch = fakeFetch(async () => {
      throw new TypeError('fetch failed', { cause });
    });
    const error = await expectFeedError(fetchMap(CONFIG, { fetch }), 'NETWORK');
    expect(error.code).toBe('ECONNREFUSED');
  });

  it('segnala lo stato HTTP e chiude il corpo', async () => {
    const onCancel = vi.fn();
    const body = streamingBody([encode('pagina di errore')], { onCancel });
    const fetch = fakeFetch(async () => new Response(body, { status: 503 }));
    const error = await expectFeedError(fetchMap(CONFIG, { fetch }), 'HTTP_STATUS');
    expect(error.status).toBe(503);
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('non segue un reindirizzamento', async () => {
    const headers = { Location: 'http://altro.example.test/map.jpg?code=token-finto-0123' };
    const fetch = fakeFetch(async () => new Response(null, { status: 302, headers }));
    const error = await expectFeedError(fetchMap(CONFIG, { fetch }), 'REDIRECT');
    expect(error.status).toBe(302);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('rifiuta una risposta con stato 200 che non è un JPG, per esempio una pagina HTML', async () => {
    const html = '<html><body>code=token-finto-0123</body></html>';
    const fetch = fakeFetch(async () => new Response(html, { status: 200 }));
    const error = await expectFeedError(fetchMap(CONFIG, { fetch }), 'NOT_JPEG');
    expect(error.message).toBe("Il feed non ha restituito un'immagine JPG");
  });

  it.each([
    ['vuota', new Uint8Array(0)],
    ['più corta della firma', JPEG.slice(0, 2)],
    ['con la firma di un PNG', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])],
  ])('rifiuta una risposta %s', async (_name, body) => {
    const fetch = fakeFetch(async () => new Response(body));
    await expectFeedError(fetchMap(CONFIG, { fetch }), 'NOT_JPEG');
  });
});

describe('fetchMap: limite di 4 MB', () => {
  it('vale 4 MB, sotto il limite delle risposte di Vercel (D-62)', () => {
    expect(MAP_MAX_BYTES).toBe(4 * 1024 * 1024);
  });

  it('rifiuta subito una risposta che dichiara più di 4 MB e lo dice nel messaggio', async () => {
    const onCancel = vi.fn();
    const body = streamingBody([JPEG], { onCancel });
    const headers = { 'Content-Length': String(MAP_MAX_BYTES + 1) };
    const fetch = fakeFetch(async () => new Response(body, { headers }));
    const error = await expectFeedError(fetchMap(CONFIG, { fetch }), 'TOO_LARGE');
    expect(error.message).toBe('Risposta del feed oltre il limite di 4 MB');
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('si ferma appena il corpo supera 4 MB, anche senza Content-Length', async () => {
    const chunk = jpegOfSize(1024 * 1024);
    let sent = 0;
    const onCancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent++;
        controller.enqueue(chunk); // non finisce mai: senza il limite il test non terminerebbe
      },
      cancel: onCancel,
    });
    const fetch = fakeFetch(async () => new Response(body));
    await expectFeedError(fetchMap(CONFIG, { fetch }), 'TOO_LARGE');
    expect(sent).toBeLessThanOrEqual(6);
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('accetta un JPG di 4 MB esatti', async () => {
    const fetch = fakeFetch(async () => new Response(jpegOfSize(MAP_MAX_BYTES)));
    expect(await fetchMap(CONFIG, { fetch })).toHaveLength(MAP_MAX_BYTES);
  });

  it('per il feed il limite resta 8 MB, anche nel messaggio', async () => {
    const headers = { 'Content-Length': String(FEED_MAX_BYTES + 1) };
    const fetch = fakeFetch(async () => new Response(null, { headers }));
    const error = await expectFeedError(fetchFeed(CONFIG, { fetch }), 'TOO_LARGE');
    expect(error.message).toBe('Risposta del feed oltre il limite di 8 MB');
  });
});

describe('fetchSavegame: lettura riuscita (T-26)', () => {
  it('chiede il salvataggio con il codice e restituisce il testo, che parseSavegame legge', async () => {
    const fetch = fakeFetch(async () => new Response(SAVEGAME_BYTES, { status: 200 }));
    const xml = await fetchSavegame(CONFIG, { fetch });

    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.origin).toBe('http://giants.example.test:8080');
    // Richiesta verificata nel browser (V-10): il test la fissa, così un cambio è voluto e passa da qui
    expect(url.pathname).toBe('/feed/dedicated-server-savegame.html');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      code: 'token-finto-0123',
      file: 'careerSavegame',
    });

    expect(xml.startsWith('\uFEFF')).toBe(true); // il BOM resta, come lo manda il server
    expect(parseSavegame(xml).mods).toHaveLength(1001);
  });

  it('è una richiesta di sola lettura: GET, senza corpo, senza reindirizzamenti e con un segnale per il timeout', async () => {
    const fetch = fakeFetch(async () => new Response('<careerSavegame/>'));
    await fetchSavegame(CONFIG, { fetch });
    const init = fetch.mock.calls[0]?.[1];
    expect(init?.redirect).toBe('manual');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.body).toBeUndefined();
  });

  it('rimette insieme un salvataggio arrivato in più pezzi, anche a metà di un carattere', async () => {
    const bytes = encode('<careerSavegame title="Città"/>');
    const split = bytes.indexOf(0xc3) + 1;
    const body = streamingBody([bytes.slice(0, split), bytes.slice(split)], { close: true });
    const fetch = fakeFetch(async () => new Response(body));
    expect(await fetchSavegame(CONFIG, { fetch })).toBe('<careerSavegame title="Città"/>');
  });

  it('usa il fetch globale se non ne riceve uno', async () => {
    const fetch = fakeFetch(async () => new Response('<careerSavegame/>'));
    vi.stubGlobal('fetch', fetch);
    await fetchSavegame(CONFIG);
    expect(fetch).toHaveBeenCalledOnce();
  });
});

describe('fetchSavegame: errori tipizzati senza segreti (T-26)', () => {
  it('interrompe la richiesta senza risposta allo scadere dei 5 s', async () => {
    vi.useFakeTimers();
    const result = expectFeedError(fetchSavegame(CONFIG, { fetch: hangingFetch() }), 'TIMEOUT');
    await vi.advanceTimersByTimeAsync(FEED_TIMEOUT_MS);
    await result;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('trasforma un errore di rete in NETWORK, senza indirizzo né codice del feed', async () => {
    const cause = Object.assign(
      new Error(
        'connect ECONNREFUSED http://giants.example.test:8080/feed/dedicated-server-savegame.html?code=token-finto-0123',
      ),
      { code: 'ECONNREFUSED' },
    );
    const fetch = fakeFetch(async () => {
      throw new TypeError('fetch failed', { cause });
    });
    const error = await expectFeedError(fetchSavegame(CONFIG, { fetch }), 'NETWORK');
    expect(error.code).toBe('ECONNREFUSED');
  });

  it('segnala lo stato HTTP e chiude il corpo', async () => {
    const onCancel = vi.fn();
    const body = streamingBody([encode('pagina di errore')], { onCancel });
    const fetch = fakeFetch(async () => new Response(body, { status: 404 }));
    const error = await expectFeedError(fetchSavegame(CONFIG, { fetch }), 'HTTP_STATUS');
    expect(error.status).toBe(404);
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('non segue un reindirizzamento', async () => {
    const headers = { Location: 'http://altro.example.test/?code=token-finto-0123' };
    const fetch = fakeFetch(async () => new Response(null, { status: 302, headers }));
    await expectFeedError(fetchSavegame(CONFIG, { fetch }), 'REDIRECT');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('rifiuta una risposta oltre 8 MB, anche senza Content-Length', async () => {
    const onCancel = vi.fn();
    const body = streamingBody([new Uint8Array(FEED_MAX_BYTES), new Uint8Array(1)], { onCancel });
    const fetch = fakeFetch(async () => new Response(body));
    await expectFeedError(fetchSavegame(CONFIG, { fetch }), 'TOO_LARGE');
    expect(onCancel).toHaveBeenCalledOnce();
  });
});
