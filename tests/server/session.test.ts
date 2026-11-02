import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  SESSION_COOKIE_NAME,
  SESSION_MAX_AGE_SEC,
  createSessionToken,
  verifySessionToken,
} from '../../server/auth/session';

// Segreti finti (P-04): lunghi almeno 32 caratteri come richiede la sessione
const SECRET = 'segreto-finto-della-sessione-0123456789';
const OTHER_SECRET = 'un-altro-segreto-finto-0123456789-abc';
const NOW = Date.UTC(2026, 10, 2, 12, 0, 0);
const MAX_AGE_MS = SESSION_MAX_AGE_SEC * 1000;

// Cookie con un payload scelto da noi, firmato con il segreto giusto: simula un payload di forma
// sbagliata ma con firma valida
function forge(body: unknown, secret = SECRET): string {
  const payload = Buffer.from(JSON.stringify(body)).toString('base64url');
  return `${payload}.${createHmac('sha256', secret).update(payload).digest('base64url')}`;
}

describe('createSessionToken e verifySessionToken', () => {
  it('il cookie firmato si verifica e restituisce utente e scadenza a 30 giorni', () => {
    const token = createSessionToken('utente-finto', SECRET, NOW);
    expect(verifySessionToken(token, SECRET, NOW + 1000)).toEqual({
      u: 'utente-finto',
      exp: NOW + MAX_AGE_MS,
    });
  });

  it('ha la forma payload.firma e non mostra la password né il segreto', () => {
    const token = createSessionToken('utente-finto', SECRET, NOW);
    expect(token.split('.')).toHaveLength(2);
    expect(token).not.toContain(SECRET);
    expect(SESSION_COOKIE_NAME).toBe('fs25_session');
  });

  it('scade: valido fino a un istante prima della scadenza, scaduto alla scadenza', () => {
    const token = createSessionToken('utente-finto', SECRET, NOW);
    expect(verifySessionToken(token, SECRET, NOW + MAX_AGE_MS - 1)).not.toBeNull();
    expect(verifySessionToken(token, SECRET, NOW + MAX_AGE_MS)).toBeNull();
    expect(verifySessionToken(token, SECRET, NOW + MAX_AGE_MS + 86_400_000)).toBeNull();
  });

  it('rifiuta una firma alterata', () => {
    const token = createSessionToken('utente-finto', SECRET, NOW);
    const last = token.at(-1) === 'A' ? 'B' : 'A';
    expect(verifySessionToken(token.slice(0, -1) + last, SECRET, NOW)).toBeNull();
    expect(verifySessionToken(`${token}A`, SECRET, NOW)).toBeNull();
  });

  it('rifiuta un payload manomesso con la vecchia firma (cambio utente o scadenza)', () => {
    const [body, signature] = createSessionToken('utente-finto', SECRET, NOW).split('.');
    const decoded = JSON.parse(Buffer.from(body ?? '', 'base64url').toString('utf8')) as object;
    for (const change of [{ u: 'altro-utente' }, { exp: NOW + 10 * MAX_AGE_MS }]) {
      const tampered = Buffer.from(JSON.stringify({ ...decoded, ...change })).toString('base64url');
      expect(verifySessionToken(`${tampered}.${signature}`, SECRET, NOW)).toBeNull();
    }
  });

  it('rifiuta un cookie firmato con un altro segreto', () => {
    const token = createSessionToken('utente-finto', OTHER_SECRET, NOW);
    expect(verifySessionToken(token, SECRET, NOW)).toBeNull();
  });

  it.each([
    ['vuoto', ''],
    ['senza punto', 'abcdef'],
    ['firma vuota', 'abcdef.'],
    ['payload vuoto', '.abcdef'],
    ['tre parti', 'a.b.c'],
    ['rumore', '!!!.???'],
  ])('rifiuta un cookie malformato: %s', (_nome, token) => {
    expect(verifySessionToken(token, SECRET, NOW)).toBeNull();
  });

  it('rifiuta un payload firmato bene ma di forma sbagliata', () => {
    expect(
      verifySessionToken(forge({ u: 'utente-finto', exp: NOW + 1000 }), SECRET, NOW),
    ).not.toBeNull();
    for (const body of [
      null,
      'testo',
      [],
      {},
      { u: 'utente-finto' },
      { exp: NOW + 1000 },
      { u: '', exp: NOW + 1000 },
      { u: 42, exp: NOW + 1000 },
      { u: 'utente-finto', exp: '9999999999999' },
      { u: 'utente-finto', exp: null },
    ]) {
      expect(verifySessionToken(forge(body), SECRET, NOW)).toBeNull();
    }
  });

  it('rifiuta un segreto troppo corto, in firma e in verifica, senza mostrarlo', () => {
    const short = 'corto-ma-non-vuoto';
    expect(() => createSessionToken('utente-finto', short, NOW)).toThrow('almeno 32');
    expect(() => verifySessionToken('a.b', short, NOW)).toThrow('almeno 32');
    expect(() => createSessionToken('utente-finto', short, NOW)).not.toThrow(short);
  });
});
