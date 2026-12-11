// Integrazione di GET /api/status (T-10; 02-design.md §3.2, §4.1, §4.4; D-54).
// fetch e socket sono sempre finti: nessun contatto con il feed o con il server di gioco (P-03).
// Gli indirizzi finti usano `.invalid`, un dominio che per standard non esiste mai (RFC 2606).
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { createConnection, type Socket } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { GET as status } from '../../api/status';
import type { ApiError, StatusResponse } from '../../shared/api-types';
import { NOTE_GAME_PAUSED, NOTE_WEB_DOWN } from '../../core/status/derive-status';
import { SESSION_COOKIE_NAME, createSessionToken } from '../../server/auth/session';
import { FEED_MAX_BYTES, FEED_TIMEOUT_MS } from '../../server/sources/feed';

// Sostituisce `node:net` per tutto il file: il ping usa il socket finto di `socketThat`
vi.mock('node:net', () => ({ createConnection: vi.fn() }));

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
  AUTH_PASSWORD: 'password-finta-non-usata-da-status',
  SESSION_SECRET: SECRET,
  SERVER_TIMEZONE: 'Europe/Berlin',
};
// Nessuno di questi valori deve uscire nelle risposte o nei log (P-04)
const SECRETS = [
  'codice-finto-del-feed',
  'giants.invalid',
  'game.invalid',
  'admin-finto',
  'password-admin-finta',
  SECRET,
  'code=',
];

const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
const FEED_BYTES = readFileSync(join(fixtures, 'feed-acceso.xml'));

// Feed minimi scritti a mano, nella forma del fixture
const FEED_WAITING =
  '<Server name="Partita" mapName="Mappa" version="1.0.0.0">' +
  '<Slots capacity="8" numUsed="0"><Player isUsed="false"/></Slots><Mods/></Server>';
// Forma del feed senza partita DA VERIFICARE (V-1): per ora nome e mappa vuoti (§4.1, D-51)
const FEED_NO_GAME = '<Server name="" mapName="" version="1.0.0.0"/>';
// Il feed vero a partita ferma (11/12, V-1): nessun attributo, otto slot vuoti e nessuna mod
const FEED_STOPPED = readFileSync(join(fixtures, 'feed-fermo.xml'));

// --- Richieste, fetch e socket finti ------------------------------------------------------------

function statusRequest(withSession = true): Request {
  const headers = new Headers();
  if (withSession) {
    headers.set('cookie', `${SESSION_COOKIE_NAME}=${createSessionToken(USER, SECRET)}`);
  }
  return new Request('https://sito.example/api/status', { headers });
}

type FetchImpl = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function feedThat(impl: FetchImpl) {
  const fetch = vi.fn<typeof globalThis.fetch>(impl);
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const feedReturns = (body: BodyInit | null, init?: ResponseInit) =>
  feedThat(async () => new Response(body, init));

/** fetch che non risponde mai: si sblocca solo quando fetchFeed annulla la richiesta. */
const feedHangs = () =>
  feedThat(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('annullata')));
      }),
  );

/** fetch che risponde dopo `ms` millisecondi (con i timer finti, quelli del test). */
const feedAfter = (ms: number, body: BodyInit) =>
  feedThat(() => new Promise((resolve) => setTimeout(() => resolve(new Response(body)), ms)));

class FakeSocket extends EventEmitter {
  destroyed = false;
  destroy(): void {
    this.destroyed = true;
  }
}

/** Il socket del ping si connette dopo `ms` millisecondi (con i timer finti, quelli del test). */
function socketConnectsAfter(ms: number) {
  vi.mocked(createConnection).mockImplementation(() => {
    const socket = new FakeSocket();
    setTimeout(() => socket.emit('connect'), ms);
    return socket as unknown as Socket;
  });
}

/** Il socket del ping si connette, rifiuta la connessione o non risponde mai. */
function socketThat(behavior: 'connect' | 'refuse' | 'hang') {
  const connect = vi.mocked(createConnection);
  connect.mockImplementation(() => {
    const socket = new FakeSocket();
    // Dopo un microtask: il ping registra i suoi ascoltatori appena il socket è creato
    queueMicrotask(() => {
      if (behavior === 'connect') socket.emit('connect');
      if (behavior === 'refuse') {
        socket.emit('error', Object.assign(new Error('rifiutata'), { code: 'ECONNREFUSED' }));
      }
    });
    return socket as unknown as Socket;
  });
  return connect;
}

async function readStatus(response: Response): Promise<StatusResponse> {
  expect(response.status).toBe(200);
  // clone: il corpo resta leggibile per il controllo dei segreti
  return (await response.clone().json()) as StatusResponse;
}

let errorLog: MockInstance<typeof console.error>;

/** Corpo della risposta e log degli errori non devono contenere nessun valore segreto. */
async function expectNoSecrets(response: Response): Promise<void> {
  const text = (await response.clone().text()) + JSON.stringify(errorLog.mock.calls);
  for (const secret of SECRETS) expect(text).not.toContain(secret);
}

beforeEach(() => {
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
  vi.mocked(createConnection).mockReset();
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// --- Test ---------------------------------------------------------------------------------------

describe('GET /api/status: accesso e configurazione', () => {
  it('senza sessione risponde 401 e non contatta né il feed né la porta di gioco', async () => {
    const fetch = feedReturns(FEED_BYTES);
    const connect = socketThat('connect');
    const response = await status(statusRequest(false));
    expect(response.status).toBe(401);
    expect(((await response.json()) as ApiError).error).toBe('UNAUTHENTICATED');
    expect(fetch).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('con un’env mancante risponde 500 INTERNAL senza contattare il server', async () => {
    vi.stubEnv('FEED_TOKEN', '');
    const fetch = feedReturns(FEED_BYTES);
    const connect = socketThat('connect');
    const response = await status(statusRequest());
    expect(response.status).toBe(500);
    expect(((await response.json()) as ApiError).error).toBe('INTERNAL');
    expect(fetch).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });
});

describe('GET /api/status: commandsEnabled (R-44, D-112)', () => {
  it.each([
    ['production', true],
    ['preview', false],
    ['development', false],
    ['', false],
  ])('con VERCEL_ENV=«%s» dice commandsEnabled %s', async (env, expected) => {
    vi.stubEnv('VERCEL_ENV', env);
    feedReturns(FEED_BYTES);
    socketThat('connect');
    const body = await readStatus(await status(statusRequest()));
    expect(body.commandsEnabled).toBe(expected);
  });

  it('in locale, senza VERCEL_ENV, dice commandsEnabled falso', async () => {
    vi.stubEnv('VERCEL_ENV', undefined as unknown as string);
    feedReturns(FEED_BYTES);
    socketThat('connect');
    expect((await readStatus(await status(statusRequest()))).commandsEnabled).toBe(false);
  });

  it('lo dice anche con il feed che non risponde', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    feedThat(async () => {
      throw new TypeError('fetch failed');
    });
    socketThat('refuse');
    expect((await readStatus(await status(statusRequest()))).commandsEnabled).toBe(true);
  });
});

describe('GET /api/status: stati del server', () => {
  it('con il feed acceso risponde IN_GIOCO con partita, giocatori, mod e ping TCP', async () => {
    feedReturns(FEED_BYTES);
    socketThat('connect');
    const response = await status(statusRequest());
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = await readStatus(response);
    expect(body.state).toBe('IN_GIOCO');
    expect(body.server).toMatchObject({ mapName: 'Illschwang', slotsUsed: 6, slotsTotal: 8 });
    expect(body.players).toHaveLength(6);
    expect(body.activeModCount).toBe(1001);
    expect(body.ping?.method).toBe('tcp');
    expect(body.notes).toEqual([]);
    expect(Number.isNaN(Date.parse(body.checkedAt))).toBe(false);
    await expectNoSecrets(response);
  });

  it('riporta il veicolo di chi guida e nessuna coordinata, nemmeno nel testo della risposta (R-20, D-68)', async () => {
    feedReturns(FEED_BYTES);
    socketThat('connect');
    const response = await status(statusRequest());
    const text = await response.clone().text();
    const body = await readStatus(response);
    expect(body.players.map((p) => p.vehicle?.name ?? null)).toEqual([
      null,
      'MF 7400',
      '6030 Comfort Series',
      null,
      '150-170',
      null,
    ]);
    expect(body.players[1]?.vehicle?.levels).toEqual([
      { fillType: 'DIESEL', level: 308.973 },
      { fillType: 'AIR', level: 3096.561 },
    ]);
    // Le coordinate del fixture (giocatori a piedi e veicoli guidati) non compaiono in nessuna forma
    const coordinates = FEED_BYTES.toString('utf8').matchAll(/ [xyz]="(-?\d+\.\d+)"/g);
    const leaked = [...coordinates]
      .map((m) => m[1] ?? '')
      .filter((c) => text.includes(c) || text.includes(String(Number(c))));
    expect(leaked).toEqual([]);
    expect(text).not.toMatch(/"[xyz]":/);
  });

  it('fa partire feed e ping insieme, senza aspettare il feed (§4.1)', async () => {
    let answerFeed: (response: Response) => void = () => undefined;
    const fetch = feedThat(() => new Promise((resolve) => (answerFeed = resolve)));
    const connect = socketThat('connect');
    const pending = status(statusRequest());
    // Il feed non ha ancora risposto, ma il ping è già partito
    expect(fetch).toHaveBeenCalledOnce();
    expect(connect).toHaveBeenCalledOnce();
    answerFeed(new Response(FEED_BYTES));
    expect((await readStatus(await pending)).state).toBe('IN_GIOCO');
  });

  it('con zero giocatori risponde IN_ATTESA con la nota della pausa', async () => {
    feedReturns(FEED_WAITING);
    socketThat('connect');
    const body = await readStatus(await status(statusRequest()));
    expect(body.state).toBe('IN_ATTESA');
    expect(body.notes).toEqual([NOTE_GAME_PAUSED]);
    expect(body.activeModCount).toBe(0);
  });

  it('con il feed senza partita risponde FERMA, senza note (D-54)', async () => {
    feedReturns(FEED_NO_GAME);
    socketThat('connect');
    const body = await readStatus(await status(statusRequest()));
    expect(body.state).toBe('FERMA');
    expect(body.server).toBeNull();
    expect(body.notes).toEqual([]);
  });

  it('con il feed vero a partita ferma risponde FERMA, senza partita né mod', async () => {
    feedReturns(FEED_STOPPED);
    socketThat('connect');
    const body = await readStatus(await status(statusRequest()));
    expect(body.state).toBe('FERMA');
    expect(body.server).toBeNull();
    expect(body.players).toEqual([]);
    expect(body.activeModCount).toBeNull();
    expect(body.notes).toEqual([]);
  });

  it('con un errore di rete del feed e il TCP che risponde: IRRAGGIUNGIBILE con la nota', async () => {
    feedThat(async () => {
      throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    });
    socketThat('connect');
    const response = await status(statusRequest());
    const body = await readStatus(response);
    expect(body.state).toBe('IRRAGGIUNGIBILE');
    expect(body.notes).toEqual([NOTE_WEB_DOWN]);
    expect(body.ping?.method).toBe('tcp');
    expect(body.server).toBeNull();
    await expectNoSecrets(response);
  });

  it('se né feed né TCP rispondono entro il timeout: IRRAGGIUNGIBILE senza ping', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    feedHangs();
    socketThat('hang');
    const pending = status(statusRequest());
    await vi.advanceTimersByTimeAsync(FEED_TIMEOUT_MS);
    const body = await readStatus(await pending);
    expect(body.state).toBe('IRRAGGIUNGIBILE');
    expect(body.ping).toBeNull();
    expect(body.notes).toEqual([]);
  });

  it('se la porta di gioco rifiuta il TCP usa il tempo di risposta del feed (R-13)', async () => {
    feedReturns(FEED_BYTES);
    socketThat('refuse');
    const body = await readStatus(await status(statusRequest()));
    expect(body.state).toBe('IN_GIOCO');
    expect(body.ping?.method).toBe('feed');
  });

  it('riporta i millisecondi misurati: quelli del TCP, non quelli del feed (R-13)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    feedAfter(120, FEED_BYTES);
    socketConnectsAfter(25);
    const pending = status(statusRequest());
    await vi.advanceTimersByTimeAsync(120);
    expect((await readStatus(await pending)).ping).toEqual({ ms: 25, method: 'tcp' });
  });

  it('senza TCP riporta i millisecondi del feed fino alle intestazioni (R-13)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    feedAfter(120, FEED_BYTES);
    socketThat('refuse');
    const pending = status(statusRequest());
    await vi.advanceTimersByTimeAsync(120);
    expect((await readStatus(await pending)).ping).toEqual({ ms: 120, method: 'feed' });
  });
});

describe('GET /api/status: feed che risponde ma non si può usare (D-54)', () => {
  it.each<[string, () => void]>([
    ['stato HTTP 403', () => feedReturns('vietato', { status: 403 })],
    ['stato HTTP 503', () => feedReturns(null, { status: 503 })],
    [
      'reindirizzamento',
      () => feedReturns(null, { status: 302, headers: { Location: 'http://altrove.invalid/' } }),
    ],
    [
      'risposta oltre 8 MB',
      () => feedReturns('x', { headers: { 'Content-Length': String(FEED_MAX_BYTES + 1) } }),
    ],
  ])('%s → 502 FEED_UNAVAILABLE', async (_title, arrange) => {
    arrange();
    socketThat('connect');
    const response = await status(statusRequest());
    expect(response.status).toBe(502);
    const body = (await response.clone().json()) as ApiError;
    expect(body.error).toBe('FEED_UNAVAILABLE');
    expect(body.message).toBe('Il feed del server non è raggiungibile.');
    expect(errorLog).toHaveBeenCalledOnce(); // il dettaglio va solo nei log di Vercel
    await expectNoSecrets(response);
  });

  it.each([
    ['XML non valido', '<Server name="a"'],
    [
      'formato inatteso',
      '<Server name="a" mapName="b" version="1"><Slots capacity="otto" numUsed="0"/><Mods/></Server>',
    ],
  ])('%s → 500 INTERNAL, con un messaggio generico', async (_title, xml) => {
    feedReturns(xml);
    socketThat('connect');
    const response = await status(statusRequest());
    expect(response.status).toBe(500);
    const body = (await response.clone().json()) as ApiError;
    expect(body.error).toBe('INTERNAL');
    expect(body.message).toBe('Errore interno: riprova più tardi.');
    await expectNoSecrets(response);
  });
});
