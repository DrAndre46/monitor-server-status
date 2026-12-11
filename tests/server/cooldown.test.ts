import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  ANALYSIS_COOLDOWN,
  COMMAND_COOLDOWN,
  COOLDOWN_COOKIE_NAME,
  COOLDOWN_PATH,
  COOLDOWN_SEC,
  checkCooldown,
  cooldownCookie,
  MOD_COOLDOWN,
} from '../../server/auth/cooldown';
import { createSessionToken } from '../../server/auth/session';

// Segreti finti (P-04): lunghi almeno 32 caratteri come richiede la sessione
const SECRET = 'segreto-finto-della-sessione-0123456789';
const OTHER_SECRET = 'un-altro-segreto-finto-0123456789-abc';
const NOW = Date.UTC(2026, 10, 12, 12, 0, 0);

/** Richiesta con l'header `Cookie` dato, o senza nessun cookie. */
function requestWith(cookie?: string): Request {
  const headers = new Headers();
  if (cookie !== undefined) headers.set('cookie', cookie);
  return new Request('https://sito.example/api/log/analyze', { method: 'POST', headers });
}

/** Il browser rimanda `nome=valore`, senza gli attributi del `Set-Cookie`. */
function sentBack(setCookie: string): string {
  return setCookie.split(';')[0] ?? '';
}

function tokenOf(setCookie: string): string {
  return sentBack(setCookie).slice(`${COOLDOWN_COOKIE_NAME}=`.length);
}

// Cookie con un payload scelto da noi, con la firma di questo modulo: simula una forma sbagliata ma firmata
function forge(body: unknown, secret = SECRET): string {
  const payload = Buffer.from(JSON.stringify(body)).toString('base64url');
  const signature = createHmac('sha256', secret)
    .update(`${COOLDOWN_COOKIE_NAME}.${payload}`)
    .digest('base64url');
  return `${COOLDOWN_COOKIE_NAME}=${payload}.${signature}`;
}

describe('cooldownCookie', () => {
  it('ha il nome atteso, dura 60 s ed è limitato all’API dell’analisi', () => {
    const cookie = cooldownCookie(SECRET, NOW);
    expect(COOLDOWN_COOKIE_NAME).toBe('fs25_cooldown');
    expect(COOLDOWN_SEC).toBe(60);
    expect(cookie.startsWith(`${COOLDOWN_COOKIE_NAME}=`)).toBe(true);
    expect(cookie).toContain('Max-Age=60');
    expect(cookie).toContain(`Path=${COOLDOWN_PATH}`);
    expect(COOLDOWN_PATH).toBe('/api/log/analyze');
  });

  it('è HttpOnly, Secure e SameSite=Lax', () => {
    const attributes = cooldownCookie(SECRET, NOW).split('; ');
    expect(attributes).toEqual(expect.arrayContaining(['HttpOnly', 'Secure', 'SameSite=Lax']));
  });

  it('ha la forma payload.firma e non mostra il segreto', () => {
    const cookie = cooldownCookie(SECRET, NOW);
    expect(tokenOf(cookie).split('.')).toHaveLength(2);
    expect(cookie).not.toContain(SECRET);
  });
});

describe('checkCooldown', () => {
  it('senza cookie l’analisi è permessa', () => {
    expect(checkCooldown(requestWith(), SECRET, NOW)).toEqual({ allowed: true });
  });

  it('subito dopo un’analisi chiede di aspettare 60 s', () => {
    const cookie = sentBack(cooldownCookie(SECRET, NOW));
    expect(checkCooldown(requestWith(cookie), SECRET, NOW)).toEqual({
      allowed: false,
      retryAfterSec: 60,
    });
  });

  it('i secondi mancanti scendono con il tempo', () => {
    const cookie = sentBack(cooldownCookie(SECRET, NOW));
    expect(checkCooldown(requestWith(cookie), SECRET, NOW + 30_000)).toEqual({
      allowed: false,
      retryAfterSec: 30,
    });
    expect(checkCooldown(requestWith(cookie), SECRET, NOW + 59_500)).toEqual({
      allowed: false,
      retryAfterSec: 0.5,
    });
  });

  it('dopo 60 s l’analisi è di nuovo permessa', () => {
    const cookie = sentBack(cooldownCookie(SECRET, NOW));
    expect(checkCooldown(requestWith(cookie), SECRET, NOW + 59_999).allowed).toBe(false);
    expect(checkCooldown(requestWith(cookie), SECRET, NOW + 60_000)).toEqual({ allowed: true });
    expect(checkCooldown(requestWith(cookie), SECRET, NOW + 600_000)).toEqual({ allowed: true });
  });

  it('trova il cookie fra gli altri, come quello di sessione', () => {
    const header = `fs25_session=altro; ${sentBack(cooldownCookie(SECRET, NOW))}; tema=scuro`;
    expect(checkCooldown(requestWith(header), SECRET, NOW + 10_000)).toEqual({
      allowed: false,
      retryAfterSec: 50,
    });
  });

  it('un orologio indietro non allunga l’attesa oltre 60 s', () => {
    // Un’altra istanza della funzione ha scritto il cookie con un'ora in anticipo di 20 s
    const cookie = sentBack(cooldownCookie(SECRET, NOW + 20_000));
    expect(checkCooldown(requestWith(cookie), SECRET, NOW)).toEqual({
      allowed: false,
      retryAfterSec: 60,
    });
  });

  it('una firma alterata vale come nessun cookie', () => {
    const token = tokenOf(cooldownCookie(SECRET, NOW));
    const last = token.at(-1) === 'A' ? 'B' : 'A';
    for (const tampered of [token.slice(0, -1) + last, `${token}A`]) {
      const request = requestWith(`${COOLDOWN_COOKIE_NAME}=${tampered}`);
      expect(checkCooldown(request, SECRET, NOW)).toEqual({ allowed: true });
    }
  });

  it('un’ora cambiata a mano, con la vecchia firma, non vale', () => {
    const [body, signature] = tokenOf(cooldownCookie(SECRET, NOW - 120_000)).split('.');
    const decoded = JSON.parse(Buffer.from(body ?? '', 'base64url').toString('utf8')) as object;
    const fresh = Buffer.from(JSON.stringify({ ...decoded, t: NOW })).toString('base64url');
    const request = requestWith(`${COOLDOWN_COOKIE_NAME}=${fresh}.${signature}`);
    // Sarebbe un blocco di 60 s se la firma tenesse: invece il cookie viene scartato
    expect(checkCooldown(request, SECRET, NOW)).toEqual({ allowed: true });
  });

  it('un cookie firmato con un altro segreto non conta', () => {
    const cookie = sentBack(cooldownCookie(OTHER_SECRET, NOW));
    expect(checkCooldown(requestWith(cookie), SECRET, NOW)).toEqual({ allowed: true });
  });

  it('un cookie di sessione, messo al posto del cooldown, non conta', () => {
    const request = requestWith(
      `${COOLDOWN_COOKIE_NAME}=${createSessionToken('utente', SECRET, NOW)}`,
    );
    expect(checkCooldown(request, SECRET, NOW)).toEqual({ allowed: true });
  });

  it.each<[string, unknown]>([
    ['senza l’ora', {}],
    ['con l’ora in testo', { t: String(NOW) }],
    ['con l’ora non finita', { t: null }],
    ['non un oggetto', 42],
  ])('un payload firmato ma %s vale come nessun cookie', (_title, payload) => {
    expect(checkCooldown(requestWith(forge(payload)), SECRET, NOW)).toEqual({ allowed: true });
    // La stessa forma, con l'ora giusta, bloccherebbe: il controllo è davvero sulla forma
    expect(checkCooldown(requestWith(forge({ t: NOW })), SECRET, NOW).allowed).toBe(false);
  });

  it.each(['', 'senza-punto', 'a.b.c', '.firma', 'corpo.', '@@@.@@@'])(
    'un valore malformato (%j) vale come nessun cookie',
    (value) => {
      const request = requestWith(`${COOLDOWN_COOKIE_NAME}=${value}`);
      expect(checkCooldown(request, SECRET, NOW)).toEqual({ allowed: true });
    },
  );
});

describe('cooldown dei comandi (D-112)', () => {
  const commandRequest = (cookie?: string): Request => {
    const headers = new Headers();
    if (cookie !== undefined) headers.set('cookie', cookie);
    return new Request('https://sito.example/api/server/stop', { method: 'POST', headers });
  };

  it('ha un cookie e un percorso suoi, separati da quelli dell’analisi', () => {
    expect(COMMAND_COOLDOWN.cookieName).not.toBe(ANALYSIS_COOLDOWN.cookieName);
    expect(COMMAND_COOLDOWN.path).toBe('/api/server');
    const cookie = cooldownCookie(SECRET, NOW, COMMAND_COOLDOWN);
    expect(cookie.startsWith(`${COMMAND_COOLDOWN.cookieName}=`)).toBe(true);
    expect(cookie).toContain('Max-Age=60');
    expect(cookie).toContain('Path=/api/server;');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
  });

  it('dopo un comando fa attendere 60 s e poi libera', () => {
    const cookie = sentBack(cooldownCookie(SECRET, NOW, COMMAND_COOLDOWN));
    expect(checkCooldown(commandRequest(cookie), SECRET, NOW + 20_000, COMMAND_COOLDOWN)).toEqual({
      allowed: false,
      retryAfterSec: 40,
    });
    expect(checkCooldown(commandRequest(cookie), SECRET, NOW + 60_000, COMMAND_COOLDOWN)).toEqual({
      allowed: true,
    });
  });

  it('un comando non fa attendere l’analisi e un’analisi non fa attendere un comando', () => {
    const commandCookie = sentBack(cooldownCookie(SECRET, NOW, COMMAND_COOLDOWN));
    const analysisCookie = sentBack(cooldownCookie(SECRET, NOW));
    expect(checkCooldown(requestWith(commandCookie), SECRET, NOW + 1000)).toEqual({
      allowed: true,
    });
    expect(
      checkCooldown(commandRequest(analysisCookie), SECRET, NOW + 1000, COMMAND_COOLDOWN),
    ).toEqual({
      allowed: true,
    });
  });

  it('un cookie dell’analisi rinominato non vale per i comandi (la firma lega il nome)', () => {
    const token = tokenOf(cooldownCookie(SECRET, NOW));
    const renamed = `${COMMAND_COOLDOWN.cookieName}=${token}`;
    expect(checkCooldown(commandRequest(renamed), SECRET, NOW + 1000, COMMAND_COOLDOWN)).toEqual({
      allowed: true,
    });
  });
});

describe('cooldown delle mod (T-51, D-109, D-119)', () => {
  const modRequest = (cookie?: string): Request => {
    const headers = new Headers();
    if (cookie !== undefined) headers.set('cookie', cookie);
    return new Request('https://sito.example/api/mods/activate', { method: 'POST', headers });
  };

  it('ha un cookie e un percorso suoi: /api/mods, diverso da /api/server', () => {
    expect(MOD_COOLDOWN.cookieName).not.toBe(COMMAND_COOLDOWN.cookieName);
    expect(MOD_COOLDOWN.cookieName).not.toBe(ANALYSIS_COOLDOWN.cookieName);
    expect(MOD_COOLDOWN.path).toBe('/api/mods');
    const cookie = cooldownCookie(SECRET, NOW, MOD_COOLDOWN);
    expect(cookie.startsWith(`${MOD_COOLDOWN.cookieName}=`)).toBe(true);
    expect(cookie).toContain('Max-Age=60');
    expect(cookie).toContain('Path=/api/mods;');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
  });

  it('dopo un’azione fa attendere 60 s e poi libera', () => {
    const cookie = sentBack(cooldownCookie(SECRET, NOW, MOD_COOLDOWN));
    expect(checkCooldown(modRequest(cookie), SECRET, NOW + 20_000, MOD_COOLDOWN)).toEqual({
      allowed: false,
      retryAfterSec: 40,
    });
    expect(checkCooldown(modRequest(cookie), SECRET, NOW + 60_000, MOD_COOLDOWN)).toEqual({
      allowed: true,
    });
  });

  it('non si mescola con i comandi del server né con l’analisi, nemmeno rinominando il cookie', () => {
    const modCookie = sentBack(cooldownCookie(SECRET, NOW, MOD_COOLDOWN));
    expect(checkCooldown(requestWith(modCookie), SECRET, NOW + 1000)).toEqual({ allowed: true });
    expect(
      checkCooldown(
        modRequest(sentBack(cooldownCookie(SECRET, NOW, COMMAND_COOLDOWN))),
        SECRET,
        NOW + 1000,
        MOD_COOLDOWN,
      ),
    ).toEqual({ allowed: true });
    const renamed = `${MOD_COOLDOWN.cookieName}=${tokenOf(cooldownCookie(SECRET, NOW, COMMAND_COOLDOWN))}`;
    expect(checkCooldown(modRequest(renamed), SECRET, NOW + 1000, MOD_COOLDOWN)).toEqual({
      allowed: true,
    });
  });
});
