import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SCRYPT_PARAMS,
  PasswordHashError,
  hashPassword,
  parsePasswordHash,
  verifyPassword,
} from '../../server/auth/password';

// Password finta: nessun dato reale (P-04). Costo minimo accettato, per non rallentare i test.
const PASSWORD = 'password-finta-per-i-test';
const CHEAP = { N: 16384, r: 8, p: 1 };

describe('hashPassword', () => {
  it('produce il formato scrypt$N$r$p$salt$hash con i parametri predefiniti', async () => {
    const hash = await hashPassword(PASSWORD);
    const [scheme, n, r, p, salt, key] = hash.split('$');
    expect(scheme).toBe('scrypt');
    expect([Number(n), Number(r), Number(p)]).toEqual([
      DEFAULT_SCRYPT_PARAMS.N,
      DEFAULT_SCRYPT_PARAMS.r,
      DEFAULT_SCRYPT_PARAMS.p,
    ]);
    expect(salt).toMatch(/^[A-Za-z0-9_-]{22}$/); // 16 byte in base64url
    expect(key).toMatch(/^[A-Za-z0-9_-]{86}$/); // 64 byte in base64url
  });

  it('non contiene la password e usa un salt diverso a ogni chiamata', async () => {
    const [a, b] = await Promise.all([
      hashPassword(PASSWORD, CHEAP),
      hashPassword(PASSWORD, CHEAP),
    ]);
    expect(a).not.toBe(b);
    expect(a).not.toContain(PASSWORD);
  });

  it('rifiuta una password vuota e parametri fuori dai limiti', async () => {
    await expect(hashPassword('', CHEAP)).rejects.toThrow('vuota');
    await expect(hashPassword(PASSWORD, { N: 1024, r: 8, p: 1 })).rejects.toThrow(
      PasswordHashError,
    );
    await expect(hashPassword(PASSWORD, { N: 20000, r: 8, p: 1 })).rejects.toThrow(
      PasswordHashError,
    );
  });
});

describe('verifyPassword', () => {
  it('accetta la password giusta e rifiuta quella sbagliata', async () => {
    const hash = await hashPassword(PASSWORD);
    expect(await verifyPassword(PASSWORD, hash)).toBe(true);
    expect(await verifyPassword(`${PASSWORD}!`, hash)).toBe(false);
    expect(await verifyPassword('', hash)).toBe(false);
  });

  it("legge i parametri dall'hash, non dai valori predefiniti", async () => {
    const hash = await hashPassword(PASSWORD, CHEAP);
    expect(hash.startsWith('scrypt$16384$8$1$')).toBe(true);
    expect(await verifyPassword(PASSWORD, hash)).toBe(true);
  });

  it("perdona lo spazio o l'a capo incollato insieme al valore", async () => {
    const hash = await hashPassword(PASSWORD, CHEAP);
    expect(await verifyPassword(PASSWORD, `${hash}\n`)).toBe(true);
    expect(await verifyPassword(PASSWORD, ` ${hash} `)).toBe(true);
  });

  it('con un hash manomesso risponde false, senza lanciare', async () => {
    const hash = await hashPassword(PASSWORD, CHEAP);
    // Si altera il primo carattere dell'hash, non l'ultimo: l'ultimo ha bit di riempimento ignorati
    const parts = hash.split('$');
    const key = parts[5] ?? '';
    parts[5] = (key.startsWith('A') ? 'B' : 'A') + key.slice(1);
    expect(await verifyPassword(PASSWORD, parts.join('$'))).toBe(false);
  });

  it('con un hash illeggibile lancia PasswordHashError senza mostrare il valore', async () => {
    const broken = 'scrypt$16384$8$1$salefinto$hashfinto';
    await expect(verifyPassword(PASSWORD, broken)).rejects.toThrow(PasswordHashError);
    await expect(verifyPassword(PASSWORD, broken)).rejects.not.toThrow(/salefinto|hashfinto/);
  });
});

describe('parsePasswordHash', () => {
  const salt = 'A'.repeat(22);
  const key = 'B'.repeat(86);
  const valid = `scrypt$16384$8$1$${salt}$${key}`;

  it('legge un hash ben formato', () => {
    const parsed = parsePasswordHash(valid);
    expect(parsed.params).toEqual(CHEAP);
    expect(parsed.salt).toHaveLength(16);
    expect(parsed.hash).toHaveLength(64);
  });

  it.each([
    ['vuoto', ''],
    ['schema diverso', valid.replace('scrypt', 'bcrypt')],
    ['campi mancanti', `scrypt$16384$8$${salt}$${key}`],
    ['campi in più', `${valid}$x`],
    ['N non numerico', valid.replace('16384', 'abc')],
    ['N non potenza di 2', valid.replace('16384', '20000')],
    ['N troppo basso', valid.replace('16384', '8192')],
    ['N troppo alto', valid.replace('16384', String(2 ** 21))],
    ['r a zero', valid.replace('$8$', '$0$')],
    ['p troppo alto', valid.replace('$1$', '$99$')],
    ['costo di memoria eccessivo', valid.replace('16384$8', `${2 ** 20}$16`)],
    ['salt con caratteri non validi', valid.replace(salt, `${'A'.repeat(21)}+`)],
    ['salt troppo corto', valid.replace(salt, 'AAAA')],
    ['hash troppo corto', valid.replace(key, 'BBBB')],
  ])('rifiuta: %s', (_nome, stored) => {
    expect(() => parsePasswordHash(stored)).toThrow(PasswordHashError);
  });
});
