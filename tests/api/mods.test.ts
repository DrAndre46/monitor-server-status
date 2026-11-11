// Integrazione di GET /api/mods (T-25; 02-design.md §3.2; R-30; D-77).
// fetch è sempre finto: nessun contatto con il feed né con il server di gioco (P-03).
// Gli indirizzi finti usano `.invalid`, un dominio che per standard non esiste mai (RFC 2606).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { GET as mods } from '../../api/mods';
import type { ApiError, ModsResponse } from '../../shared/api-types';
import { SESSION_COOKIE_NAME, createSessionToken } from '../../server/auth/session';
import { FEED_MAX_BYTES, FEED_TIMEOUT_MS } from '../../server/sources/feed';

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
  AUTH_PASSWORD: 'password-finta-non-usata-da-mods',
  SESSION_SECRET: SECRET,
  SERVER_TIMEZONE: 'UTC',
};
// Nessuno di questi valori deve uscire nel corpo o nei log (P-04)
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
// Forma del feed senza partita DA VERIFICARE (V-1): per ora nome e mappa vuoti (§4.1, D-51)
const FEED_NO_GAME = '<Server name="" mapName="" version="1.0.0.0"/>';

// --- Richieste e fetch finti --------------------------------------------------------------------

function modsRequest(withSession = true): Request {
  const headers = new Headers();
  if (withSession) {
    headers.set('cookie', `${SESSION_COOKIE_NAME}=${createSessionToken(USER, SECRET)}`);
  }
  return new Request('https://sito.example/api/mods', { headers });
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

async function readMods(response: Response): Promise<ModsResponse> {
  expect(response.status).toBe(200);
  // clone: il corpo resta leggibile per il controllo dei segreti
  return (await response.clone().json()) as ModsResponse;
}

async function readError(response: Response): Promise<ApiError> {
  return (await response.clone().json()) as ApiError;
}

let errorLog: MockInstance<typeof console.error>;

/** Corpo della risposta e log degli errori non devono contenere nessun valore segreto. */
async function expectNoSecrets(response: Response): Promise<void> {
  const text = (await response.clone().text()) + JSON.stringify(errorLog.mock.calls);
  for (const secret of SECRETS) expect(text).not.toContain(secret);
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

describe('GET /api/mods: accesso e configurazione', () => {
  it('senza sessione risponde 401 e non contatta il feed (P-05)', async () => {
    const fetch = feedReturns(FEED_BYTES);
    const response = await mods(modsRequest(false));
    expect(response.status).toBe(401);
    expect((await readError(response)).error).toBe('UNAUTHENTICATED');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('con un’env mancante risponde 500 INTERNAL senza contattare il feed', async () => {
    vi.stubEnv('FEED_TOKEN', '');
    const fetch = feedReturns(FEED_BYTES);
    const response = await mods(modsRequest());
    expect(response.status).toBe(500);
    expect((await readError(response)).error).toBe('INTERNAL');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('GET /api/mods: elenco delle mod attive (R-30)', () => {
  it('con il feed acceso restituisce le 1001 mod del feed, di cui 9 DLC', async () => {
    const fetch = feedReturns(FEED_BYTES);
    const response = await mods(modsRequest());
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = await readMods(response);
    expect(fetch).toHaveBeenCalledOnce();
    expect(body.active).toHaveLength(1001);
    expect(body.active.filter((mod) => mod.isDlc)).toHaveLength(9);
    expect(Number.isNaN(Date.parse(body.checkedAt))).toBe(false);
    await expectNoSecrets(response);
  });

  it('ogni mod ha nome tecnico, titolo, autore, versione e hash, come il parser', async () => {
    feedReturns(FEED_BYTES);
    const body = await readMods(await mods(modsRequest()));
    for (const mod of body.active) {
      expect(Object.keys(mod).sort()).toEqual(
        ['author', 'hash', 'isDlc', 'name', 'title', 'version'].sort(),
      );
      expect(mod.isDlc).toBe(mod.name.startsWith('pdlc_'));
    }
    // La doppia codifica di autore e versione è già risolta dal parser (D-52)
    expect(body.active.some((mod) => mod.version.includes('&#93;'))).toBe(false);
  });

  it('con il feed senza partita restituisce un elenco vuoto (D-77)', async () => {
    feedReturns(FEED_NO_GAME);
    const body = await readMods(await mods(modsRequest()));
    expect(body.active).toEqual([]);
  });
});

describe('GET /api/mods: errori del feed (§3.2, D-77)', () => {
  it.each<[string, () => void]>([
    [
      'errore di rete',
      () =>
        feedThat(async () => {
          throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
        }),
    ],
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
    const response = await mods(modsRequest());
    expect(response.status).toBe(502);
    const body = await readError(response);
    expect(body.error).toBe('FEED_UNAVAILABLE');
    expect(body.message).toBe('Il feed del server non è raggiungibile.');
    expect(errorLog).toHaveBeenCalledOnce(); // il dettaglio va solo nei log di Vercel
    await expectNoSecrets(response);
  });

  it('se il feed non risponde entro il timeout → 502 FEED_UNAVAILABLE, non un elenco vuoto', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    feedHangs();
    const pending = mods(modsRequest());
    await vi.advanceTimersByTimeAsync(FEED_TIMEOUT_MS);
    const response = await pending;
    expect(response.status).toBe(502);
    expect((await readError(response)).error).toBe('FEED_UNAVAILABLE');
    await expectNoSecrets(response);
  });

  it.each([
    ['XML non valido', '<Server name="a"'],
    [
      'formato inatteso',
      '<Server name="a" mapName="b" version="1"><Slots capacity="8" numUsed="0"/>' +
        '<Mods><Mod author="x" version="1" hash="h">Senza nome</Mod></Mods></Server>',
    ],
  ])('%s → 500 INTERNAL, con un messaggio generico (D-54)', async (_title, xml) => {
    feedReturns(xml);
    const response = await mods(modsRequest());
    expect(response.status).toBe(500);
    const body = await readError(response);
    expect(body.error).toBe('INTERNAL');
    expect(body.message).toBe('Errore interno: riprova più tardi.');
    await expectNoSecrets(response);
  });
});
