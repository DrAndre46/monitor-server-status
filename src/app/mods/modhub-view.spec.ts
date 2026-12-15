import { describe, expect, it } from 'vitest';
import { installedMod } from '../core/mod-manage-store.testing';
import { hubEntry } from '../core/modhub-store.testing';
import {
  WAITED_HINT,
  categoryLabel,
  displayName,
  doneHint,
  doneText,
  formatElapsed,
  hubRange,
  hubRows,
  installingName,
  requiresText,
  waitedText,
} from './modhub-view';
import { searchRows } from './mod-view';

describe('hubRows', () => {
  const ROSSA = hubEntry('1', { title: 'Casa Rossa', author: 'Mario', file: 'FS25_Casa.zip' });
  const SILO = hubEntry('2', { title: 'Silo Grande', deps: ['FS25_Base.zip', 'FS25_Altro.zip'] });

  it('segna «già sul server» le mod il cui file c’è già', () => {
    const rows = hubRows([ROSSA, SILO], new Set(['FS25_Casa.zip']));

    expect(rows.map((row) => row.installed)).toEqual([true, false]);
  });

  it('«Richiede» c’è solo se la riga ha le dipendenze', () => {
    const [rossa, silo] = hubRows([ROSSA, SILO], new Set());

    expect(rossa?.requires).toBeNull();
    expect(silo?.requires).toBe('Richiede: FS25_Base.zip, FS25_Altro.zip');
    expect(requiresText([])).toBeNull();
  });

  it('il filtro della pagina cerca per titolo, file e autore, senza accenti né maiuscole', () => {
    const rows = hubRows(
      [ROSSA, SILO, hubEntry('3', { title: 'Trattore', author: 'Società Àgricola' })],
      new Set(),
    );

    expect(searchRows(rows, 'casa').map((row) => row.entry.id)).toEqual(['1']);
    expect(searchRows(rows, 'FS25_FINTA2').map((row) => row.entry.id)).toEqual(['2']);
    expect(searchRows(rows, 'agricola').map((row) => row.entry.id)).toEqual(['3']);
    expect(searchRows(rows, 'xyz')).toEqual([]);
  });
});

describe('hubRange', () => {
  it('dice da, a e totale', () => {
    expect(hubRange({ from: 1, to: 250, total: 5058 })).toBe('1–250 di 5058');
    expect(hubRange({ from: 5001, to: 5058, total: 5058 })).toBe('5001–5058 di 5058');
  });

  it('con zero mod non scrive un intervallo', () => {
    expect(hubRange({ from: 0, to: 0, total: 0 })).toBe('0 mod');
  });
});

describe('categoryLabel', () => {
  it('le categorie note sono in italiano, le altre restano come le scrive GIANTS', () => {
    expect(categoryLabel(1, 'All')).toBe('Tutte');
    expect(categoryLabel(10, 'Map (Europe)')).toBe('Mappe (Europa)');
    expect(categoryLabel(99, 'Nuova categoria')).toBe('Nuova categoria');
  });
});

describe('nomi', () => {
  it('displayName dice il titolo, o il file se manca', () => {
    expect(displayName({ title: 'Casa Rossa', file: 'FS25_Casa.zip' })).toBe('Casa Rossa');
    expect(displayName({ title: '', file: 'FS25_Casa.zip' })).toBe('FS25_Casa.zip');
  });

  it('installingName dal catalogo dice il titolo, da numero o link solo il numero', () => {
    expect(installingName(hubEntry('7'), '7')).toBe('Mod finta 7');
    expect(installingName(hubEntry('7', { title: '' }), '7')).toBe('FS25_Finta7.zip');
    expect(installingName(null, '313880')).toBe('la mod n. 313880');
    expect(installingName(null, null)).toBe('la mod');
  });
});

describe('formatElapsed', () => {
  it('scrive minuti e secondi', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(42)).toBe('0:42');
    expect(formatElapsed(65)).toBe('1:05');
    expect(formatElapsed(180)).toBe('3:00');
  });

  it('non scrive tempi negativi o con i decimali', () => {
    expect(formatElapsed(-3)).toBe('0:00');
    expect(formatElapsed(9.9)).toBe('0:09');
  });
});

describe('esito', () => {
  const OFF = installedMod('FS25_Off.zip', { title: 'Mod spenta', active: false, size: '1.50 MB' });
  const ON = installedMod('FS25_On.zip', { title: 'Mod accesa', active: true, size: '2.00 MB' });

  it('una mod nuova non attiva lo dice e suggerisce di attivarla', () => {
    expect(doneText([OFF])).toBe('Mod spenta (1.50 MB) è sul server, tra le mod non attive.');
    expect(doneHint([OFF])).toContain('Attivala da «Sul server»');
  });

  it('una nuova già attiva lo dice senza suggerire di attivarla', () => {
    expect(doneText([ON])).toBe('Mod accesa (2.00 MB) è sul server, tra le mod attive.');
    expect(doneHint([ON])).not.toContain('Attivala');
  });

  it('più mod nuove: il numero e i primi cinque nomi', () => {
    const many = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((name) =>
      installedMod(`FS25_${name}.zip`, { title: name }),
    );

    expect(doneText([OFF, ON])).toBe('Sono arrivate 2 mod sul server: Mod spenta, Mod accesa.');
    expect(doneText(many)).toBe('Sono arrivate 7 mod sul server: A, B, C, D, E e altre 2.');
  });

  it('senza mod nuove il testo resta valido', () => {
    expect(doneText([])).toBe('La mod è sul server.');
  });

  it('dopo 3 minuti senza la mod dice cosa si sa e cosa no', () => {
    expect(waitedText('Mod finta 7', false)).toBe(
      'Dopo 3 minuti Mod finta 7 non è tra le mod del server.',
    );
    expect(waitedText('Mod finta 7', true)).toContain('Non sono riuscito a rileggere l’elenco');
    expect(WAITED_HINT).toContain('il sito non può distinguerli');
  });
});
