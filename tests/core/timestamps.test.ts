import { describe, expect, it } from 'vitest';
import { createIsoConverter, fileNameTimestamp } from '../../core/log/timestamps';

describe('fileNameTimestamp', () => {
  it('scrive l’ora del nome del file come un timestamp del log', () => {
    expect(fileNameTimestamp('log_2026-10-28_23-54-48.txt')).toBe('2026-10-28 23:54:48.000');
  });

  it.each(['log_2026-10-28.txt', 'game.log', 'log_2026-10-28_23-54-48.txt.bak', ''])(
    'un nome diverso (%j) dà null',
    (name) => {
      expect(fileNameTimestamp(name)).toBeNull();
    },
  );
});

describe('createIsoConverter in UTC', () => {
  const toIso = createIsoConverter('UTC');

  it('converte un timestamp del log in ISO, millisecondi compresi', () => {
    expect(toIso('2026-10-28 23:57:36.621')).toBe('2026-10-28T23:57:36.621Z');
    expect(toIso('2026-01-01 00:00:00.000')).toBe('2026-01-01T00:00:00.000Z');
  });

  it('null resta null', () => {
    expect(toIso(null)).toBeNull();
  });

  it.each([
    ['senza millisecondi', '2026-10-28 23:57:36'],
    ['con la T al posto dello spazio', '2026-10-28T23:57:36.621'],
    ['testo qualsiasi', 'Game saved'],
    ['vuoto', ''],
    ['con testo dopo', '2026-10-28 23:57:36.621 Info'],
  ])('un orario %s dà null', (_title, text) => {
    expect(toIso(text)).toBeNull();
  });

  it('un mese o un giorno che non esistono danno null, non un’altra data', () => {
    expect(toIso('2026-13-01 10:00:00.000')).toBeNull();
    expect(toIso('2026-02-30 10:00:00.000')).toBeNull();
    expect(toIso('2026-04-31 10:00:00.000')).toBeNull();
  });
});

describe('createIsoConverter con un fuso diverso (SERVER_TIMEZONE, D-71)', () => {
  it('Europe/Rome: +1 d’inverno, +2 d’estate', () => {
    const toIso = createIsoConverter('Europe/Rome');
    // L'ora legale 2026 finisce il 25 ottobre: il 28 ottobre è ora solare
    expect(toIso('2026-10-28 23:54:48.000')).toBe('2026-10-28T22:54:48.000Z');
    expect(toIso('2026-01-15 09:30:00.250')).toBe('2026-01-15T08:30:00.250Z');
    expect(toIso('2026-07-15 12:00:00.000')).toBe('2026-07-15T10:00:00.000Z');
  });

  it('America/New_York, a ovest di UTC', () => {
    const toIso = createIsoConverter('America/New_York');
    expect(toIso('2026-01-15 09:30:00.000')).toBe('2026-01-15T14:30:00.000Z');
    expect(toIso('2026-07-15 09:30:00.000')).toBe('2026-07-15T13:30:00.000Z');
  });

  it('a cavallo del cambio all’ora legale usa l’offset giusto da una parte e dall’altra', () => {
    const toIso = createIsoConverter('Europe/Rome');
    // Il 29 marzo 2026 alle 02:00 (ora solare) le lancette vanno alle 03:00
    expect(toIso('2026-03-29 01:30:00.000')).toBe('2026-03-29T00:30:00.000Z');
    expect(toIso('2026-03-29 03:30:00.000')).toBe('2026-03-29T01:30:00.000Z');
  });

  it('un orario che non esiste (le 02:30 saltate) dà comunque un istante vicino', () => {
    const iso = createIsoConverter('Europe/Rome')('2026-03-29 02:30:00.000');
    expect(iso).not.toBeNull();
    const ms = Date.parse(iso ?? '');
    expect(ms).toBeGreaterThanOrEqual(Date.parse('2026-03-29T00:30:00.000Z'));
    expect(ms).toBeLessThanOrEqual(Date.parse('2026-03-29T01:30:00.000Z'));
  });

  it('un fuso che non esiste lancia RangeError', () => {
    expect(() => createIsoConverter('Marte/Olympus')).toThrow(RangeError);
  });
});
