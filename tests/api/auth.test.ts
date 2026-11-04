// Integrazione degli handler di accesso con richieste finte (T-06): niente rete, env e segreti finti.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as login } from '../../api/login';
import { POST as logout } from '../../api/logout';
import { GET as session } from '../../api/session';
import { LOGIN_FAILURE_DELAY_MS } from '../../server/auth/login-limit';
import { SESSION_COOKIE_NAME, createSessionToken } from '../../server/auth/session';

const USER = 'utente-finto';
const PASSWORD = 'password-finta-di-prova';
const SECRET = 'segreto-finto-della-sessione-0123456789';
const DAY_MS = 86_400_000;

function stubEnv(overrides: Record<string, string> = {}): void {
  const env: Record<string, string> = {
    GIANTS_BASE_URL: 'http://giants.invalid:8080',
    FEED_TOKEN: 'codice-finto-del-feed',
    GIANTS_WEB_USER: 'admin-finto',
    GIANTS_WEB_PASSWORD: 'password-admin-finta',
    GAME_HOST: 'game.invalid',
    GAME_PORT: '12345',
    AUTH_USER: USER,
    AUTH_PASSWORD: PASSWORD,
    SESSION_SECRET: SECRET,
    SERVER_TIMEZONE: 'Europe/Berlin',
    ...overrides,
  };
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
}

// Ogni test usa un indirizzo diverso: il limite dei tentativi vive nella memoria del modulo
let nextHost = 1;
function newClient(): string {
  return `203.0.113.${nextHost++}`;
}

function loginRequest(client: string, body: unknown): Request {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return new Request('https://sito.example/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': client },
    body: text,
  });
}

const goodCredentials = { username: USER, password: PASSWORD };

// Il vero setTimeout, preso prima che i timer finti lo sostituiscano: serve a dare tempo alle letture asincrone
const realSetTimeout = globalThis.setTimeout;
const realPause = (ms: number): Promise<void> =>
  new Promise((resolve) => realSetTimeout(resolve, ms));

// Un tentativo fallito aspetta 1 s con setTimeout (finto): si fa avanzare il tempo finché risponde.
// La lettura del corpo gira fuori dai timer finti, quindi tra un avanzamento e l'altro si aspetta davvero.
async function settle<T>(pending: Promise<T>): Promise<T> {
  let result: T | undefined;
  let failure: unknown;
  pending.then(
    (response) => (result = response),
    (error: unknown) => (failure = error),
  );
  for (let i = 0; i < 200 && result === undefined && failure === undefined; i++) {
    await vi.advanceTimersByTimeAsync(LOGIN_FAILURE_DELAY_MS);
    await realPause(5);
  }
  if (failure !== undefined) throw failure;
  if (result === undefined) throw new Error('L’handler non ha risposto.');
  return result;
}

function sessionCookieValue(response: Response): string {
  const setCookie = response.headers.get('set-cookie') ?? '';
  const match = new RegExp(`${SESSION_COOKIE_NAME}=([^;]+)`).exec(setCookie);
  if (!match?.[1]) throw new Error('Cookie di sessione assente.');
  return match[1];
}

function sessionRequest(cookie?: string): Request {
  const headers = new Headers();
  if (cookie !== undefined) headers.set('cookie', cookie);
  return new Request('https://sito.example/api/session', { headers });
}

beforeEach(() => {
  stubEnv();
  // Falsi solo setTimeout (il ritardo di 1 s) e Date (la finestra di 15 minuti)
  vi.useFakeTimers({ toFake: ['setTimeout', 'Date'] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('POST /api/login', () => {
  it('con credenziali corrette risponde 204 con il cookie di sessione e nessun corpo', async () => {
    const response = await login(loginRequest(newClient(), goodCredentials));
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    const cookie = response.headers.get('set-cookie') ?? '';
    expect(cookie.split('; ')).toEqual(
      expect.arrayContaining(['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000']),
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('il cookie contiene una sessione valida per l’utente configurato', async () => {
    const response = await login(loginRequest(newClient(), goodCredentials));
    const check = await session(
      sessionRequest(`${SESSION_COOKIE_NAME}=${sessionCookieValue(response)}`),
    );
    expect(check.status).toBe(200);
    expect(await check.json()).toMatchObject({ user: USER });
  });

  it('con password errata risponde 401 «Credenziali non valide» dopo 1 s', async () => {
    vi.useRealTimers();
    const start = Date.now();
    const response = await login(loginRequest(newClient(), { ...goodCredentials, password: 'x' }));
    // Un minimo di tolleranza: i timer di Node possono scattare qualche ms prima
    expect(Date.now() - start).toBeGreaterThanOrEqual(LOGIN_FAILURE_DELAY_MS - 20);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: 'INVALID_CREDENTIALS',
      message: 'Credenziali non valide',
    });
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('una password che è prefisso o estensione di quella giusta viene rifiutata', async () => {
    const client = newClient();
    for (const password of [PASSWORD.slice(0, -1), `${PASSWORD}x`, PASSWORD.toUpperCase()]) {
      const response = await settle(login(loginRequest(client, { ...goodCredentials, password })));
      expect(response.status).toBe(401);
      expect(response.headers.get('set-cookie')).toBeNull();
    }
  });

  it('la risposta non dice quale campo è sbagliato: utente errato e password errata coincidono', async () => {
    const client = newClient();
    const wrongPassword = await settle(
      login(loginRequest(client, { ...goodCredentials, password: 'sbagliata' })),
    );
    const wrongUser = await settle(
      login(loginRequest(client, { ...goodCredentials, username: 'altro' })),
    );
    expect(wrongUser.status).toBe(wrongPassword.status);
    expect(await wrongUser.json()).toEqual(await wrongPassword.json());
  });

  it('un corpo non valido o incompleto vale come credenziali errate', async () => {
    const client = newClient();
    for (const body of [
      'non è json',
      '{}',
      '[]',
      { username: USER },
      { username: 1, password: 2 },
    ]) {
      const response = await settle(login(loginRequest(client, body)));
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({ error: 'INVALID_CREDENTIALS' });
    }
  });

  it('scarta un corpo troppo lungo anche se contiene le credenziali giuste', async () => {
    const padded = JSON.stringify(goodCredentials) + ' '.repeat(5000);
    const response = await settle(login(loginRequest(newClient(), padded)));
    expect(response.status).toBe(401);
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('dopo 5 errori risponde 429 subito, anche con le credenziali giuste, con retryAfterSec', async () => {
    const client = newClient();
    for (let i = 0; i < 5; i++) {
      const failed = await settle(
        login(loginRequest(client, { ...goodCredentials, password: 'x' })),
      );
      expect(failed.status).toBe(401);
    }
    // Nessun timer da far avanzare: il rifiuto è immediato
    const blocked = await login(loginRequest(client, goodCredentials));
    expect(blocked.status).toBe(429);
    const body = (await blocked.json()) as { error: string; retryAfterSec: number };
    expect(body.error).toBe('TOO_MANY_ATTEMPTS');
    expect(body.retryAfterSec).toBeGreaterThan(0);
    expect(body.retryAfterSec).toBeLessThanOrEqual(900);
    expect(blocked.headers.get('retry-after')).toBe(String(body.retryAfterSec));
    expect(blocked.headers.get('set-cookie')).toBeNull();
  });

  it('richieste in parallelo non aggirano il limite: oltre le prime 5 risponde 429', async () => {
    const client = newClient();
    const attempt = (): Promise<Response> =>
      login(loginRequest(client, { ...goodCredentials, password: 'x' }));
    const responses = await settle(Promise.all(Array.from({ length: 8 }, attempt)));
    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status === 401)).toHaveLength(5);
    expect(statuses.filter((status) => status === 429)).toHaveLength(3);
  });

  it('il blocco è per client e finisce dopo 15 minuti', async () => {
    const client = newClient();
    for (let i = 0; i < 5; i++) {
      await settle(login(loginRequest(client, { ...goodCredentials, password: 'x' })));
    }
    const other = await login(loginRequest(newClient(), goodCredentials));
    expect(other.status).toBe(204);
    expect((await login(loginRequest(client, goodCredentials))).status).toBe(429);
    vi.setSystemTime(Date.now() + 15 * 60 * 1000 + 1000);
    expect((await login(loginRequest(client, goodCredentials))).status).toBe(204);
  });

  it('un accesso riuscito azzera gli errori precedenti', async () => {
    const client = newClient();
    const fail = (): Promise<Response> =>
      settle(login(loginRequest(client, { ...goodCredentials, password: 'x' })));
    for (let i = 0; i < 4; i++) await fail();
    expect((await login(loginRequest(client, goodCredentials))).status).toBe(204);
    for (let i = 0; i < 4; i++) await fail();
    expect((await login(loginRequest(client, goodCredentials))).status).toBe(204);
  });

  it('con env mancanti risponde 500 generico, senza i nomi delle variabili', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubEnv({ SESSION_SECRET: '' });
    const response = await login(loginRequest(newClient(), goodCredentials));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('SESSION_SECRET');
    // Il dettaglio resta nei log di Vercel (§4.4)
    expect(log).toHaveBeenCalledOnce();
    expect(String(log.mock.calls[0]?.[0])).toContain('SESSION_SECRET');
  });
});

describe('password di accesso nelle env (D-66)', () => {
  it('con AUTH_PASSWORD troppo corta risponde 500 generico e il valore non finisce nei log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    stubEnv({ AUTH_PASSWORD: 'corta12' });
    const response = await login(loginRequest(newClient(), goodCredentials));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('corta12');
    expect(log).toHaveBeenCalledOnce();
    const logged = String(log.mock.calls[0]?.[0]);
    expect(logged).toContain('AUTH_PASSWORD');
    expect(logged).not.toContain('corta12');
  });
});

describe('POST /api/logout', () => {
  it('risponde 204 e cancella il cookie, anche senza sessione', () => {
    const response = logout();
    expect(response.status).toBe(204);
    const parts = (response.headers.get('set-cookie') ?? '').split('; ');
    expect(parts[0]).toBe(`${SESSION_COOKIE_NAME}=`);
    expect(parts).toContain('Max-Age=0');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});

describe('GET /api/session', () => {
  it('senza cookie risponde 401 UNAUTHENTICATED', async () => {
    const response = await session(sessionRequest());
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: 'UNAUTHENTICATED' });
  });

  it('con una sessione valida risponde utente e scadenza a 30 giorni', async () => {
    const token = createSessionToken(USER, SECRET);
    const response = await session(sessionRequest(`altro=1; ${SESSION_COOKIE_NAME}=${token}`));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { user: string; expiresAt: string };
    expect(body.user).toBe(USER);
    const days = (Date.parse(body.expiresAt) - Date.now()) / DAY_MS;
    expect(days).toBeGreaterThan(29.99);
    expect(days).toBeLessThanOrEqual(30);
  });

  it('cookie alterato, scaduto o firmato con un altro segreto → 401', async () => {
    const valid = createSessionToken(USER, SECRET);
    const tampered = valid.slice(0, -1) + (valid.endsWith('A') ? 'B' : 'A');
    const expired = createSessionToken(USER, SECRET, Date.now() - 31 * DAY_MS);
    const foreign = createSessionToken(USER, 'un-altro-segreto-finto-0123456789-abc');
    for (const token of [tampered, expired, foreign]) {
      const response = await session(sessionRequest(`${SESSION_COOKIE_NAME}=${token}`));
      expect(response.status).toBe(401);
    }
  });
});

describe('segreti nelle risposte (P-04)', () => {
  it('nessuna risposta contiene password o segreto di sessione', async () => {
    const client = newClient();
    const responses = [
      await settle(login(loginRequest(client, { ...goodCredentials, password: 'x' }))),
      await login(loginRequest(newClient(), goodCredentials)),
      logout(),
      await session(sessionRequest()),
    ];
    for (const response of responses) {
      const headers = [...response.headers].map(([name, value]) => `${name}: ${value}`).join('\n');
      const dump = `${response.status}\n${headers}\n${await response.text()}`;
      for (const secret of [PASSWORD, SECRET]) expect(dump).not.toContain(secret);
    }
  });
});
