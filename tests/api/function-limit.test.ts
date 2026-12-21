// Vercel Hobby ammette al massimo 12 funzioni per deploy (T-51, D-119): ogni file di `api/` che esporta un
// gestore ne conta una. Con troppe il deploy fallisce, e lo si scoprirebbe solo su Vercel. Questo test lo
// scopre prima. Le rotte dello zip dal sito (T-53, D-128) stanno in `api/mods/[action].ts`, non in file nuovi.
import { readdirSync } from 'node:fs';
import { basename } from 'node:path';
import { describe, expect, it } from 'vitest';

const MAX_FUNCTIONS = 12;

describe('limite di funzioni di Vercel Hobby', () => {
  // File AppleDouble `._*` dell'SSD (D-72) e tsconfig.json non sono funzioni
  const functions = readdirSync(new URL('../../api/', import.meta.url), {
    recursive: true,
    encoding: 'utf8',
  })
    .filter((file) => file.endsWith('.ts') && !basename(file).startsWith('._'))
    .sort();

  it(`api/ non ha più di ${String(MAX_FUNCTIONS)} funzioni`, () => {
    expect(functions.length).toBeLessThanOrEqual(MAX_FUNCTIONS);
  });

  it('le rotte delle mod stanno tutte in una sola funzione', () => {
    expect(functions.filter((file) => file.startsWith('mods/'))).toEqual(['mods/[action].ts']);
  });
});
