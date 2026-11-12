// Integrazione di GET /api/giants-check, PROVA TEMPORANEA di T-16 (D-76): si toglie con l'endpoint.
// fetch è sempre finto: nessun contatto con l'interfaccia GIANTS (P-03).
// Gli indirizzi finti usano `.invalid`, un dominio che per standard non esiste mai (RFC 2606).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_COOKIE_NAME, createSessionToken } from '../../server/auth/session';
import { GIANTS_TIMEOUT_MS } from '../../server/sources/giants-web';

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
  AUTH_PASSWORD: 'password-finta-del-sito',
  SESSION_SECRET: SECRET,
  SERVER_TIMEZONE: 'UTC',
};
const COOKIE_VALUE = 'cookie-segreto-42';
// Né segreti né testo del log (ha i nomi dei giocatori) devono uscire dalla risposta (P-04, P-06)
const FORBIDDEN_TEXT = [
  'giants.invalid',
  'admin-finto',
  'password-admin-finta',
  'codice-finto-del-feed',
  COOKIE_VALUE,
  'Game saved successfully',
  'GIANTS Engine Runtime',
];

const LOGS_PAGE = readFileSync(
  fileURLToPath(new URL('../fixtures/logs-page.html', import.meta.url)),
);
const LOGIN_PAGE = '<form><input type="password" name="password"></form>';

type Handler = (request: Request) => Promise<Response>;

/** Carica l'handler da zero, così ogni test parte senza sessione GIANTS in memoria. */
async function loadHandler(): Promise<Handler> {
  vi.resetModules();
  return (await import('../../api/giants-check')).GET;
}

function checkRequest(withSession = true): Request {
  const headers = new Headers();
  if (withSession) {
    headers.set('cookie', `${SESSION_COOKIE_NAME}=${createSessionToken(USER, SECRET)}`);
  }
  return new Request('https://sito.example/api/giants-check', { headers });
}

/** Il login risponde con il cookie; la pagina dei log con le risposte date, l'ultima ripetuta. */
function giantsThat(...pages: (() => Response)[]) {
  let index = 0;
  const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
    if (new URL(String(input)).pathname === '/index.html') {
      return new Response(null, {
        status: 302,
        headers: { Location: '/index.html', 'Set-Cookie': `SID=${COOKIE_VALUE}; Path=/` },
      });
    }
    return (pages[Math.min(index++, pages.length - 1)] ?? pages[0])();
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const logsAnswer = () => new Response(LOGS_PAGE);
const loginPageAnswer = () => new Response(LOGIN_PAGE);

async function expectClean(response: Response): Promise<void> {
  const text = (await response.clone().text()) + JSON.stringify([...response.headers]);
  for (const forbidden of FORBIDDEN_TEXT) expect(text).not.toContain(forbidden);
}

beforeEach(() => {
  for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('GET /api/giants-check (prova temporanea)', () => {
  it('senza sessione del sito risponde 401 e non contatta nulla', async () => {
    const fetch = giantsThat(logsAnswer);
    const response = await (await loadHandler())(checkRequest(false));
    expect(response.status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('riporta login, cookie senza valore e dati del log, senza segreti né testo del log', async () => {
    const fetch = giantsThat(logsAnswer);
    const response = await (await loadHandler())(checkRequest());

    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(2);
    const report = await response.clone().json();
    expect(report.reuse).toBeNull();
    expect(report.login).toMatchObject({
      ok: true,
      cookies: [{ name: 'SID', attributes: ['Path=/'] }],
    });
    expect(report.logsPage).toMatchObject({
      ok: true,
      logFile: 'log_2026-10-28_23-54-48.txt',
      logActive: true,
    });
    expect(report.logsPage.sizeBytes).toBeGreaterThan(700_000);
    // Diagnostica (D-79): una voce per risposta GIANTS, nell'ordine delle richieste
    expect(report.trace).toEqual([
      {
        request: 'login',
        status: 302,
        redirect: { sameHost: true, path: '/index.html' },
        setCookies: 1,
        bytes: 0,
        page: 'altro',
      },
      {
        request: 'logsPage',
        status: 200,
        redirect: null,
        setCookies: 0,
        bytes: LOGS_PAGE.byteLength,
        page: 'log',
      },
    ]);
    await expectClean(response);
  });

  it('alla chiamata dopo riusa la sessione e non rifà il login', async () => {
    const fetch = giantsThat(logsAnswer);
    const handler = await loadHandler();
    await handler(checkRequest());
    const report = await (await handler(checkRequest())).json();

    expect(fetch).toHaveBeenCalledTimes(3);
    expect(report.reuse).toMatchObject({ ok: true, logActive: true });
    expect(report.login).toBeNull();
  });

  it('con la sessione scaduta lo dice e rifà il login', async () => {
    giantsThat(logsAnswer, loginPageAnswer, logsAnswer);
    const handler = await loadHandler();
    await handler(checkRequest());
    const report = await (await handler(checkRequest())).json();

    expect(report.reuse).toMatchObject({ ok: false, reason: 'LOGIN_FAILED' });
    expect(report.login).toMatchObject({ ok: true });
    expect(report.logsPage).toMatchObject({ ok: true });
  });

  it('un login rifiutato è un esito della prova, non un errore del sito', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof globalThis.fetch>(async () => new Response('no', { status: 401 })),
    );
    const response = await (await loadHandler())(checkRequest());

    expect(response.status).toBe(200);
    const report = await response.clone().json();
    expect(report.login).toMatchObject({ ok: false, reason: 'LOGIN_FAILED', status: 401 });
    expect(report.logsPage).toBeNull();
    expect(report.trace).toEqual([
      { request: 'login', status: 401, redirect: null, setCookies: 0, bytes: 2, page: 'altro' },
    ]);
    await expectClean(response);
  });
});

describe('GET /api/giants-check: diagnostica del login (D-79)', () => {
  /** Il login risponde con `loginAnswer`; la pagina dei log è sempre la pagina di accesso. */
  function stubGiants(loginAnswer: () => Response) {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof globalThis.fetch>(async (input) =>
        new URL(String(input)).pathname === '/index.html' ? loginAnswer() : loginPageAnswer(),
      ),
    );
  }

  it('un rimando senza cookie: del rimando mostra solo il percorso, mai i parametri', async () => {
    stubGiants(
      () =>
        new Response(null, {
          status: 302,
          headers: {
            Location: '/index.html?username=admin-finto&password=password-admin-finta',
          },
        }),
    );
    const response = await (await loadHandler())(checkRequest());
    const report = await response.clone().json();

    expect(report.login).toMatchObject({ ok: true, cookies: [] });
    expect(report.logsPage).toMatchObject({ ok: false, reason: 'LOGIN_FAILED' });
    expect(report.trace).toEqual([
      {
        request: 'login',
        status: 302,
        redirect: { sameHost: true, path: '/index.html' },
        setCookies: 0,
        bytes: 0,
        page: 'altro',
      },
      {
        request: 'logsPage',
        status: 200,
        redirect: null,
        setCookies: 0,
        bytes: LOGIN_PAGE.length,
        page: 'accesso',
      },
    ]);
    await expectClean(response);
  });

  it('una risposta al login che è di nuovo la pagina di accesso si riconosce', async () => {
    stubGiants(loginPageAnswer);
    const response = await (await loadHandler())(checkRequest());
    const report = await response.clone().json();

    expect(report.trace[0]).toEqual({
      request: 'login',
      status: 200,
      redirect: null,
      setCookies: 0,
      bytes: LOGIN_PAGE.length,
      page: 'accesso',
    });
    await expectClean(response);
  });

  it('un rimando verso un altro host dice solo che è un altro host', async () => {
    stubGiants(
      () =>
        new Response(null, {
          status: 302,
          headers: { Location: 'http://altro.invalid/entra?password=password-admin-finta' },
        }),
    );
    const response = await (await loadHandler())(checkRequest());
    const report = await response.clone().json();

    expect(report.login).toMatchObject({ ok: false, reason: 'REDIRECT', status: 302 });
    expect(report.trace).toEqual([
      {
        request: 'login',
        status: 302,
        redirect: { sameHost: false, path: '/entra' },
        setCookies: 0,
        bytes: 0,
        page: 'altro',
      },
    ]);
    await expectClean(response);
  });

  it('una risposta al login che non finisce mai non blocca la prova', async () => {
    vi.useFakeTimers();
    try {
      // Il client annulla il corpo del login; la copia della diagnostica si ferma col timeout
      stubGiants(
        () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new TextEncoder().encode('<html>'));
              },
            }),
          ),
      );
      const pending = (await loadHandler())(checkRequest());
      await vi.advanceTimersByTimeAsync(GIANTS_TIMEOUT_MS);
      const report = await (await pending).json();

      expect(report.trace[0]).toMatchObject({ request: 'login', bytes: null, page: null });
      expect(report.trace[1]).toMatchObject({ request: 'logsPage', page: 'accesso' });
    } finally {
      vi.useRealTimers();
    }
  });
});
