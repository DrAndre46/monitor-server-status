// Protezioni dei comandi (T-49, T-50; P-12, D-112; 02-design.md §6.5): metodo, sessione, Origin, Production, attesa.
// Valori tutti inventati (P-04).
import { describe, expect, it } from 'vitest';
import { COMMAND_COOLDOWN, MOD_COOLDOWN, cooldownCookie } from '../../server/auth/cooldown';
import { SESSION_COOKIE_NAME, createSessionToken } from '../../server/auth/session';
import type { Config } from '../../server/config';
import { commandsEnabled, guardCommand, guardRead, hasSameOrigin } from '../../server/guards';
import type { ApiError } from '../../shared/api-types';

const SECRET = 'segreto-finto-della-sessione-0123456789';
const USER = 'utente-finto';
const NOW = Date.UTC(2026, 11, 7, 12, 0, 0);
const SITE = 'https://sito.example';
const PRODUCTION = { VERCEL_ENV: 'production' };

const CONFIG: Config = {
  giantsBaseUrl: 'http://giants.invalid:8080',
  feedToken: 'codice-finto',
  giantsWebUser: 'admin-finto',
  giantsWebPassword: 'password-admin-finta',
  gameHost: 'game.invalid',
  gamePort: 12345,
  authUser: USER,
  authPassword: 'password-finta',
  sessionSecret: SECRET,
  serverTimezone: 'UTC',
};

interface Options {
  method?: string;
  session?: boolean;
  origin?: string | null;
  cookies?: string[];
}

function commandRequest({
  method = 'POST',
  session = true,
  origin = SITE,
  cookies = [],
}: Options = {}) {
  const parts = [...cookies];
  if (session) parts.unshift(`${SESSION_COOKIE_NAME}=${createSessionToken(USER, SECRET, NOW)}`);
  const headers = new Headers();
  if (parts.length > 0) headers.set('cookie', parts.join('; '));
  if (origin !== null) headers.set('origin', origin);
  return new Request(`${SITE}/api/server/stop`, { method, headers });
}

async function refusal(
  result: ReturnType<typeof guardCommand>,
): Promise<{ status: number; body: ApiError | null }> {
  if (result.ok) throw new Error('doveva rifiutare');
  const text = await result.response.clone().text();
  return {
    status: result.response.status,
    body: text === '' ? null : (JSON.parse(text) as ApiError),
  };
}

describe('commandsEnabled', () => {
  it('è vera solo in Production', () => {
    expect(commandsEnabled({ VERCEL_ENV: 'production' })).toBe(true);
    expect(commandsEnabled({ VERCEL_ENV: 'preview' })).toBe(false);
    expect(commandsEnabled({ VERCEL_ENV: 'development' })).toBe(false);
    // In locale la variabile non c'è
    expect(commandsEnabled({})).toBe(false);
    expect(commandsEnabled({ VERCEL_ENV: '' })).toBe(false);
  });
});

describe('hasSameOrigin', () => {
  const withOrigin = (origin: string | null, url = `${SITE}/api/server/stop`) => {
    const headers = new Headers();
    if (origin !== null) headers.set('origin', origin);
    return new Request(url, { method: 'POST', headers });
  };

  it('accetta l’host del sito', () => {
    expect(hasSameOrigin(withOrigin(SITE))).toBe(true);
    // Lo schema visto dalla funzione può essere diverso da quello del browser
    expect(hasSameOrigin(withOrigin('http://sito.example'))).toBe(true);
  });

  it.each([
    ['un altro sito', 'https://altro.example'],
    ['un sottodominio', 'https://x.sito.example'],
    ['un’altra porta', 'https://sito.example:8443'],
    ['null', 'null'],
    ['un testo non valido', 'non-un-indirizzo'],
    ['vuoto', ''],
  ])('rifiuta %s', (_case, origin) => {
    expect(hasSameOrigin(withOrigin(origin))).toBe(false);
  });

  it('rifiuta una richiesta senza Origin', () => {
    expect(hasSameOrigin(withOrigin(null))).toBe(false);
  });
});

describe('guardCommand', () => {
  it('lascia passare una richiesta in regola', () => {
    expect(guardCommand(commandRequest(), CONFIG, PRODUCTION, NOW)).toEqual({ ok: true });
  });

  it('rifiuta un metodo diverso da POST con 405', async () => {
    const result = await refusal(
      guardCommand(commandRequest({ method: 'GET' }), CONFIG, PRODUCTION, NOW),
    );
    expect(result.status).toBe(405);
  });

  it('senza sessione risponde 401, prima di ogni altro controllo', async () => {
    const result = await refusal(
      guardCommand(commandRequest({ session: false, origin: null }), CONFIG, {}, NOW),
    );
    expect(result.status).toBe(401);
    expect(result.body?.error).toBe('UNAUTHENTICATED');
  });

  it('con un Origin sbagliato o mancante risponde 403 FORBIDDEN_ORIGIN', async () => {
    for (const origin of ['https://altro.example', null]) {
      const result = await refusal(
        guardCommand(commandRequest({ origin }), CONFIG, PRODUCTION, NOW),
      );
      expect(result.status).toBe(403);
      expect(result.body?.error).toBe('FORBIDDEN_ORIGIN');
    }
  });

  it.each([
    ['Preview', { VERCEL_ENV: 'preview' }],
    ['locale', {}],
  ])('in %s risponde 403 COMMANDS_DISABLED', async (_case, env) => {
    const result = await refusal(guardCommand(commandRequest(), CONFIG, env, NOW));
    expect(result.status).toBe(403);
    expect(result.body?.error).toBe('COMMANDS_DISABLED');
  });

  it('entro 60 s dall’ultimo comando risponde 429 con i secondi mancanti', async () => {
    const cookie = cooldownCookie(SECRET, NOW - 20_000, COMMAND_COOLDOWN).split(';')[0] ?? '';
    const result = await refusal(
      guardCommand(commandRequest({ cookies: [cookie] }), CONFIG, PRODUCTION, NOW),
    );
    expect(result.status).toBe(429);
    expect(result.body?.error).toBe('COOLDOWN');
    expect(result.body?.retryAfterSec).toBe(40);
    // Non parla di analisi: l'attesa è quella dei comandi
    expect(result.body?.message).not.toContain('Analisi');
  });

  it('dopo 60 s lascia passare di nuovo', () => {
    const cookie = cooldownCookie(SECRET, NOW - 60_000, COMMAND_COOLDOWN).split(';')[0] ?? '';
    expect(guardCommand(commandRequest({ cookies: [cookie] }), CONFIG, PRODUCTION, NOW)).toEqual({
      ok: true,
    });
  });

  it('l’attesa dell’analisi non blocca i comandi', () => {
    const cookie = cooldownCookie(SECRET, NOW - 5_000).split(';')[0] ?? '';
    expect(guardCommand(commandRequest({ cookies: [cookie] }), CONFIG, PRODUCTION, NOW)).toEqual({
      ok: true,
    });
  });
});

describe('guardRead (le impostazioni di Avvia, T-50)', () => {
  const read = (options: Options = {}) =>
    commandRequest({ method: 'GET', origin: null, ...options });

  it('lascia passare un GET con sessione in Production, senza Origin e senza attesa', () => {
    expect(guardRead(read(), CONFIG, PRODUCTION)).toEqual({ ok: true });
    // Anche durante l'attesa dei comandi: leggere non cambia nulla sul server
    const cookie = cooldownCookie(SECRET, NOW - 5_000, COMMAND_COOLDOWN).split(';')[0] ?? '';
    expect(guardRead(read({ cookies: [cookie] }), CONFIG, PRODUCTION)).toEqual({ ok: true });
  });

  it.each(['POST', 'PUT', 'DELETE'])(
    'con il metodo %s risponde 405 con Allow: GET',
    async (method) => {
      const result = guardRead(read({ method }), CONFIG, PRODUCTION);
      if (result.ok) throw new Error('doveva rifiutare');
      expect(result.response.status).toBe(405);
      expect(result.response.headers.get('Allow')).toBe('GET');
    },
  );

  it('senza sessione risponde 401', async () => {
    const result = await refusal(guardRead(read({ session: false }), CONFIG, PRODUCTION));
    expect(result.status).toBe(401);
    expect(result.body?.error).toBe('UNAUTHENTICATED');
  });

  it.each([
    ['Preview', { VERCEL_ENV: 'preview' }],
    ['locale', {}],
  ])('in %s risponde 403 COMMANDS_DISABLED: non si contatta GIANTS', async (_case, env) => {
    const result = await refusal(guardRead(read(), CONFIG, env));
    expect(result.status).toBe(403);
    expect(result.body?.error).toBe('COMMANDS_DISABLED');
  });
});

describe('guardCommand con l’attesa delle mod (T-51, D-119)', () => {
  it('con il conto delle mod fa attendere solo chi ha il suo cookie', async () => {
    const mods = cooldownCookie(SECRET, NOW - 20_000, MOD_COOLDOWN).split(';')[0] ?? '';
    const blocked = await refusal(
      guardCommand(commandRequest({ cookies: [mods] }), CONFIG, PRODUCTION, NOW, MOD_COOLDOWN),
    );
    expect(blocked.status).toBe(429);
    expect(blocked.body?.retryAfterSec).toBe(40);
    // Lo stesso cookie non ferma i comandi del server, che contano a parte
    expect(guardCommand(commandRequest({ cookies: [mods] }), CONFIG, PRODUCTION, NOW)).toEqual({
      ok: true,
    });
    // E quello dei comandi del server non ferma le mod
    const command = cooldownCookie(SECRET, NOW - 20_000, COMMAND_COOLDOWN).split(';')[0] ?? '';
    expect(
      guardCommand(commandRequest({ cookies: [command] }), CONFIG, PRODUCTION, NOW, MOD_COOLDOWN),
    ).toEqual({ ok: true });
  });

  it('le altre protezioni valgono lo stesso: sessione, Origin, Production', async () => {
    const withMod = (options: Options, env: Record<string, string> = PRODUCTION) =>
      guardCommand(commandRequest(options), CONFIG, env, NOW, MOD_COOLDOWN);
    expect((await refusal(withMod({ session: false }))).status).toBe(401);
    expect((await refusal(withMod({ origin: 'https://altro.example' }))).status).toBe(403);
    expect((await refusal(withMod({}, { VERCEL_ENV: 'preview' }))).body?.error).toBe(
      'COMMANDS_DISABLED',
    );
    expect((await refusal(withMod({ method: 'GET' }))).status).toBe(405);
  });
});

describe('guardCommand senza attesa (il token dello zip, T-53, D-128)', () => {
  it('con `null` ignora il cookie dell’attesa, ma tiene tutte le altre protezioni', async () => {
    const mods = cooldownCookie(SECRET, NOW - 1_000, MOD_COOLDOWN).split(';')[0] ?? '';
    const free = (options: Options, env: Record<string, string> = PRODUCTION) =>
      guardCommand(commandRequest(options), CONFIG, env, NOW, null);
    expect(free({ cookies: [mods] })).toEqual({ ok: true });
    expect((await refusal(free({ session: false }))).status).toBe(401);
    expect((await refusal(free({ origin: 'https://altro.example' }))).status).toBe(403);
    expect((await refusal(free({ origin: null }))).body?.error).toBe('FORBIDDEN_ORIGIN');
    expect((await refusal(free({}, { VERCEL_ENV: 'preview' }))).body?.error).toBe(
      'COMMANDS_DISABLED',
    );
    expect((await refusal(free({ method: 'GET' }))).status).toBe(405);
  });
});
