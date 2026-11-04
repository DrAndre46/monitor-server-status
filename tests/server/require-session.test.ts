import { describe, expect, it } from 'vitest';
import type { Config } from '../../server/config';
import { clearedSessionCookie, readCookie, sessionCookie } from '../../server/auth/cookie';
import { requireSession } from '../../server/auth/require-session';
import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SEC,
  createSessionToken,
} from '../../server/auth/session';

// Tutti i valori sono finti (P-04)
const SECRET = 'segreto-finto-della-sessione-0123456789';
const config: Config = {
  giantsBaseUrl: 'http://giants.invalid:8080',
  feedToken: 'codice-finto-del-feed',
  giantsWebUser: 'admin-finto',
  giantsWebPassword: 'password-admin-finta',
  gameHost: 'game.invalid',
  gamePort: 12345,
  authUser: 'utente-finto',
  authPassword: 'password-finta',
  sessionSecret: SECRET,
  serverTimezone: 'Europe/Berlin',
};

function requestWithCookie(cookie?: string): Request {
  const headers = new Headers();
  if (cookie !== undefined) headers.set('cookie', cookie);
  return new Request('https://sito.example/api/session', { headers });
}

describe('cookie di sessione', () => {
  it('sessionCookie è HttpOnly, Secure, SameSite=Lax, valido per tutto il sito e dura 30 giorni', () => {
    const value = sessionCookie('token-finto');
    expect(value.startsWith(`${SESSION_COOKIE_NAME}=token-finto;`)).toBe(true);
    for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) {
      expect(value.split('; ')).toContain(attribute);
    }
    expect(value.split('; ')).toContain(`Max-Age=${SESSION_MAX_AGE_SEC}`);
    expect(SESSION_MAX_AGE_SEC).toBe(30 * 24 * 60 * 60);
  });

  it('clearedSessionCookie svuota il valore e fa scadere subito il cookie', () => {
    const parts = clearedSessionCookie().split('; ');
    expect(parts[0]).toBe(`${SESSION_COOKIE_NAME}=`);
    expect(parts).toContain('Max-Age=0');
    for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) {
      expect(parts).toContain(attribute);
    }
  });

  it('readCookie trova il cookie tra altri e restituisce null se manca', () => {
    const request = requestWithCookie('altro=1; fs25_session=abc.def; ancora=2');
    expect(readCookie(request, 'fs25_session')).toBe('abc.def');
    expect(readCookie(request, 'mancante')).toBeNull();
    expect(readCookie(requestWithCookie(), 'fs25_session')).toBeNull();
  });

  it('readCookie non confonde un nome che finisce allo stesso modo', () => {
    expect(readCookie(requestWithCookie('x_fs25_session=no'), 'fs25_session')).toBeNull();
  });
});

describe('requireSession', () => {
  it('accetta un cookie valido e restituisce utente e scadenza', () => {
    const token = createSessionToken('utente-finto', SECRET);
    const check = requireSession(requestWithCookie(`${SESSION_COOKIE_NAME}=${token}`), config);
    expect(check.ok).toBe(true);
    if (check.ok) expect(check.session.u).toBe('utente-finto');
  });

  it('senza cookie risponde 401 UNAUTHENTICATED', async () => {
    const check = requireSession(requestWithCookie(), config);
    expect(check.ok).toBe(false);
    if (!check.ok) {
      expect(check.response.status).toBe(401);
      expect(await check.response.json()).toMatchObject({ error: 'UNAUTHENTICATED' });
    }
  });

  it('firma alterata, firmata con un altro segreto e scaduta danno lo stesso 401', async () => {
    const valid = createSessionToken('utente-finto', SECRET);
    const tampered = valid.slice(0, -1) + (valid.endsWith('A') ? 'B' : 'A');
    const otherSecret = createSessionToken('utente-finto', 'un-altro-segreto-finto-0123456789-abc');
    const expired = createSessionToken('utente-finto', SECRET, Date.now() - 31 * 86_400_000);
    for (const token of [tampered, otherSecret, expired, 'non-un-token']) {
      const check = requireSession(requestWithCookie(`${SESSION_COOKIE_NAME}=${token}`), config);
      expect(check.ok).toBe(false);
      if (!check.ok) {
        expect(check.response.status).toBe(401);
        expect(await check.response.json()).toMatchObject({ error: 'UNAUTHENTICATED' });
      }
    }
  });
});
