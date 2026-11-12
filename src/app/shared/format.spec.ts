import { describe, expect, it } from 'vitest';
import { formatSize, formatTime } from './format';

describe('formatTime', () => {
  it('mostra ore e minuti nel fuso del browser, a 24 ore', () => {
    // Orario locale del computer di prova: il risultato non dipende dal suo fuso
    const local = new Date(2026, 10, 12, 21, 8);

    expect(formatTime(local.toISOString())).toBe('21:08');
  });

  it('usa due cifre per l’ora', () => {
    expect(formatTime(new Date(2026, 10, 12, 7, 5).toISOString())).toBe('07:05');
  });

  it('senza orario o con un testo non valido dà null', () => {
    expect(formatTime(null)).toBeNull();
    expect(formatTime('ieri sera')).toBeNull();
  });
});

describe('formatSize', () => {
  it('sotto 1 KB scrive i byte, sotto 1 MB i KB interi, poi i MB con un decimale', () => {
    expect(formatSize(512)).toBe('512 byte');
    expect(formatSize(719 * 1024)).toBe('719 KB');
    expect(formatSize(807_000)).toBe('788 KB');
    expect(formatSize(1.2 * 1024 * 1024)).toBe('1,2 MB');
    expect(formatSize(8 * 1024 * 1024)).toBe('8 MB');
  });
});
