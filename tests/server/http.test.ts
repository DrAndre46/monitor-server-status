import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiError } from '../../shared/api-types';
import { ConfigError, loadConfig, type Config } from '../../server/config';
import {
  SECURITY_HEADERS,
  apiHeaders,
  errorResponse,
  internalErrorResponse,
  jsonResponse,
  redact,
  type ApiErrorCode,
} from '../../server/http';

// Valori finti: nessun dato reale (P-04). IP di documentazione (RFC 5737).
const CONFIG: Config = loadConfig({
  GIANTS_BASE_URL: 'http://giants.example.test:8080',
  FEED_TOKEN: 'token-finto-0123',
  GIANTS_WEB_USER: 'admin-finto',
  GIANTS_WEB_PASSWORD: 'password finta+admin',
  GAME_HOST: '203.0.113.7',
  GAME_PORT: '10823',
  AUTH_USER: 'utente-finto',
  AUTH_PASSWORD_HASH: 'scrypt$16384$8$1$salefinto$hashfinto',
  SESSION_SECRET: 'segreto-finto-della-sessione',
  SERVER_TIMEZONE: 'Europe/Berlin',
});

const SECRETS = [
  'token-finto-0123',
  'admin-finto',
  'password finta+admin',
  'utente-finto',
  'scrypt$16384$8$1$salefinto$hashfinto',
  'segreto-finto-della-sessione',
  'giants.example.test',
  '203.0.113.7',
  '10823',
];

function expectNoSecrets(text: string): void {
  for (const secret of SECRETS) expect(text).not.toContain(secret);
}

describe('jsonResponse', () => {
  it('serializza il corpo e imposta tipo, no-store e header di sicurezza', async () => {
    const response = jsonResponse({ ok: true }, 201);
    expect(response.status).toBe(201);
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      expect(response.headers.get(name)).toBe(value);
    }
    expect(await response.json()).toEqual({ ok: true });
  });

  it('ha gli header di §6.3', () => {
    expect(SECURITY_HEADERS).toEqual({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
    });
  });

  it('lascia a chi chiama la possibilità di cambiare la cache (es. /api/map)', () => {
    const headers = apiHeaders({ 'Cache-Control': 'private, max-age=300' });
    expect(headers.get('Cache-Control')).toBe('private, max-age=300');
    expect(headers.get('X-Frame-Options')).toBe('DENY');
  });
});

describe('errorResponse', () => {
  it.each<[ApiErrorCode, number]>([
    ['UNAUTHENTICATED', 401],
    ['INVALID_CREDENTIALS', 401],
    ['TOO_MANY_ATTEMPTS', 429],
    ['COOLDOWN', 429],
    ['FEED_UNAVAILABLE', 502],
    ['GIANTS_LOGIN_FAILED', 502],
    ['LOG_UNAVAILABLE', 502],
    ['TIMEOUT', 504],
    ['INTERNAL', 500],
  ])('%s → %i con un messaggio in italiano', async (code, status) => {
    const response = errorResponse(code);
    const body = (await response.json()) as ApiError;
    expect(response.status).toBe(status);
    expect(body.error).toBe(code);
    expect(body.message.length).toBeGreaterThan(0);
    expect(body.retryAfterSec).toBeUndefined();
    expect(response.headers.get('Retry-After')).toBeNull();
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('per le credenziali errate non dice quale campo è sbagliato (R-01)', async () => {
    const body = (await errorResponse('INVALID_CREDENTIALS').json()) as ApiError;
    expect(body.message).toBe('Credenziali non valide');
  });

  it('riporta retryAfterSec nel corpo e in Retry-After, arrotondato per eccesso', async () => {
    const response = errorResponse('COOLDOWN', { retryAfterSec: 41.2 });
    const body = (await response.json()) as ApiError;
    expect(body.retryAfterSec).toBe(42);
    expect(response.headers.get('Retry-After')).toBe('42');
  });

  it('accetta un messaggio al posto di quello di default', async () => {
    const body = (await errorResponse('TIMEOUT', { message: 'Troppo lento.' }).json()) as ApiError;
    expect(body.message).toBe('Troppo lento.');
  });
});

describe('internalErrorResponse', () => {
  afterEach(() => vi.restoreAllMocks());

  it('risponde 500 generico: nessun dettaglio e nessun nome di variabile (§4.4)', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const cause = new ConfigError(['FEED_TOKEN'], []);

    const response = internalErrorResponse(cause);
    const text = await response.text();

    expect(response.status).toBe(500);
    expect((JSON.parse(text) as ApiError).error).toBe('INTERNAL');
    expect(text).not.toContain('FEED_TOKEN');
    // il nome della variabile mancante resta nei log
    expect(String(log.mock.calls[0]?.[0])).toContain('FEED_TOKEN');
  });

  it('scrive nei log il dettaglio con i segreti nascosti', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const cause = new Error('connect ECONNREFUSED 203.0.113.7:10823 con password=password-xyz');

    const response = internalErrorResponse(cause, CONFIG);

    const logged = String(log.mock.calls[0]?.[0]);
    expect(logged).toContain('ECONNREFUSED');
    expectNoSecrets(logged);
    expect(logged).not.toContain('password-xyz');
    expectNoSecrets(await response.text());
  });

  it('gestisce anche un errore che non è un Error', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(internalErrorResponse('testo qualsiasi').status).toBe(500);
    expect(log).toHaveBeenCalledOnce();
  });
});

describe('redact: valori noti della configurazione', () => {
  it.each(SECRETS.slice(0, 6))('nasconde %s', (secret) => {
    const text = redact(`errore con ${secret} dentro`, CONFIG);
    expect(text).toBe('errore con [nascosto] dentro');
  });

  it('nasconde anche le forme codificate in un indirizzo', () => {
    const text = redact('pw=password%20finta%2Badmin e password+finta%2Badmin', CONFIG);
    expect(text).not.toContain('password');
    expect(text).not.toContain('finta');
  });

  it('nasconde origine, host e host:porta del server', () => {
    const text = redact(
      'a http://giants.example.test:8080 b giants.example.test:8080 c giants.example.test d 203.0.113.7:10823',
      CONFIG,
    );
    expectNoSecrets(text);
    expect(text).not.toContain('8080');
  });

  it('non rompe i segreti con il carattere $ (niente schemi di replace)', () => {
    expect(redact('hash scrypt$16384$8$1$salefinto$hashfinto fine', CONFIG)).toBe(
      'hash [nascosto] fine',
    );
  });
});

describe('redact: modelli riconoscibili senza configurazione', () => {
  it('nasconde un URL intero, con il codice del feed', () => {
    const text = redact('GET http://giants.example.test:8080/feed/stats.xml?code=abc123 fallito');
    expect(text).toBe('GET [indirizzo nascosto] fallito');
  });

  it('nasconde la password nella forma di un indirizzo di login', () => {
    const text = redact('fallito: index.html?login=Login&username=davide&password=pw%20segreta');
    expect(text).toBe('fallito: index.html?login=Login&username=[nascosto]&password=[nascosto]');
  });

  it.each([
    ['token=abc123', 'token=[nascosto]'],
    ['FEED_TOKEN = abc123', 'FEED_TOKEN = [nascosto]'],
    ['code=abc123&altro=1', 'code=[nascosto]&altro=1'],
    ['fs25_session=eyJ1.firma; Path=/', 'fs25_session=[nascosto]; Path=/'],
    ['password="con spazi"', 'password=[nascosto]'],
    ['{"password":"abc123","ok":1}', '{"password":[nascosto],"ok":1}'],
    ["{ feedToken: 'abc123' }", '{ feedToken: [nascosto] }'],
  ])('nasconde il valore in %s', (input, expected) => {
    expect(redact(input)).toBe(expected);
  });

  it('nasconde gli header di accesso e i bearer token', () => {
    expect(redact('Authorization: Basic dXRlbnRlOnB3\nAltro: 1')).toBe(
      'Authorization: [nascosto]\nAltro: 1',
    );
    expect(redact('Set-Cookie: sid=abc; HttpOnly')).toBe('Set-Cookie: [nascosto]');
    expect(redact('uso Bearer abc.def-123 qui')).toBe('uso Bearer [nascosto] qui');
  });

  it('nasconde un indirizzo IPv4, anche con la porta, come negli errori di rete', () => {
    expect(redact('connect ECONNREFUSED 203.0.113.7:10823')).toBe(
      'connect ECONNREFUSED [indirizzo nascosto]',
    );
  });

  it("lascia leggibile il codice dell'errore e i testi senza segreti", () => {
    expect(redact("Error: connect failed { code: 'ECONNREFUSED' }")).toBe(
      "Error: connect failed { code: 'ECONNREFUSED' }",
    );
    const plain = 'Il server non ha risposto in tempo (5 s) per la mod FS25_Crai2';
    expect(redact(plain)).toBe(plain);
  });

  it('nasconde il valore anche quando la chiave ha un prefisso molto lungo', () => {
    const prefix = 'x'.repeat(200);
    expect(redact(`${prefix}token=abc123`)).toBe(`${prefix}token=[nascosto]`);
  });

  it('resta veloce con testi lunghi fatti di parole chiave ripetute (niente ReDoS)', () => {
    // Con le espressioni di prima `token-` x 800 (circa 5 KB) impiegava oltre 4 secondi
    for (const text of ['token-'.repeat(800), 'a-'.repeat(20_000), 'password'.repeat(2_000)]) {
      const start = performance.now();
      redact(text);
      expect(performance.now() - start).toBeLessThan(500);
    }
  });

  it('è idempotente', () => {
    const once = redact('GET http://h.example.test/x?code=abc password=pw Bearer abc', CONFIG);
    expect(redact(once, CONFIG)).toBe(once);
  });
});
