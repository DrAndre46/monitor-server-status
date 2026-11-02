import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyKeys } from '../scripts/hash-password';

const SCRIPT = fileURLToPath(new URL('../scripts/hash-password.ts', import.meta.url));

describe('applyKeys', () => {
  it('accumula i caratteri e termina con Invio', () => {
    expect(applyKeys('', 'abc')).toEqual({ typed: 'abc', action: 'continue' });
    expect(applyKeys('abc', 'd')).toEqual({ typed: 'abcd', action: 'continue' });
    expect(applyKeys('abcd', '\r')).toEqual({ typed: 'abcd', action: 'done' });
    expect(applyKeys('abcd', '\n')).toEqual({ typed: 'abcd', action: 'done' });
  });

  it('gestisce una password incollata con Invio finale', () => {
    expect(applyKeys('', 'incollata-123\r')).toEqual({ typed: 'incollata-123', action: 'done' });
  });

  it('il backspace toglie un carattere intero, anche se fuori dal BMP', () => {
    expect(applyKeys('abc', '\u007f')).toEqual({ typed: 'ab', action: 'continue' });
    expect(applyKeys('ab', '\b')).toEqual({ typed: 'a', action: 'continue' });
    expect(applyKeys('a😀', '\u007f')).toEqual({ typed: 'a', action: 'continue' });
    expect(applyKeys('', '\u007f')).toEqual({ typed: '', action: 'continue' });
  });

  it('Ctrl+C e Ctrl+D annullano', () => {
    expect(applyKeys('abc', '\u0003').action).toBe('abort');
    expect(applyKeys('abc', '\u0004').action).toBe('abort');
  });

  it('ignora le frecce e gli altri tasti di controllo', () => {
    expect(applyKeys('abc', '\u001b[A')).toEqual({ typed: 'abc', action: 'continue' });
    expect(applyKeys('abc', '\t')).toEqual({ typed: 'abc', action: 'continue' });
  });

  it('accetta lettere accentate ed emoji', () => {
    expect(applyKeys('', 'caffè😀').typed).toBe('caffè😀');
  });
});

describe('script hash-password', () => {
  it("con l'input da pipe rifiuta, esce con errore e non stampa mai la password", () => {
    const password = 'password-finta-da-pipe-123';
    const result = spawnSync(
      process.execPath,
      ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', SCRIPT],
      { input: `${password}\n${password}\n`, encoding: 'utf8' },
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('terminale');
    expect(result.stdout + result.stderr).not.toContain(password);
  });
});
