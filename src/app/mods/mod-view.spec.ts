import { describe, expect, it } from 'vitest';
import type { Attribution, LogAnalysis } from '../../../shared/api-types';
import { UNKNOWN, conflict, group, report, sampleAnalysis } from '../core/analysis.testing';
import {
  conflictRows,
  issueRows,
  issuesWithImpact,
  modsWithMessages,
  notAddedRows,
  plural,
  searchRows,
} from './mod-view';

const certain = (mod: string): Attribution => ({ mod, certainty: 'certa', method: 'percorso' });

// Dati finti, in ordine sparso di proposito: l'ordinamento lo deve fare `mod-view`, non l'API
function analysisOf(overrides: Partial<LogAnalysis> = {}): LogAnalysis {
  return sampleAnalysis({
    mods: {
      presentCount: 20,
      addedCount: 15,
      dlcCount: 0,
      reports: [
        report('FS25_Basso', { basso: 5 }),
        report('FS25_Alto', { alto: 1, medio: 9 }),
        report('FS25_AltoDue', { alto: 3 }),
        report('FS25_MedioPari', { medio: 9, basso: 1 }),
        report('FS25_Senza'),
        report(
          'FS25_Scartata',
          { alto: 1 },
          {
            status: 'scartata',
            discardReason: 'Mod senza titolo: non caricata',
            inSavegame: false,
          },
        ),
        report('FS25_NC_Z', {}, { status: 'non-caricata', inSavegame: false }),
        report('FS25_NC_A', {}, { status: 'non-caricata', inSavegame: false, version: '2.0.0.0' }),
        report('FS25_NC_Salvata', {}, { status: 'non-caricata', inSavegame: true }),
      ],
    },
    groups: [
      group({ attribution: certain('FS25_Scartata') }),
      group({ attribution: certain('FS25_NC_A') }),
      group({ attribution: UNKNOWN }),
    ],
    ...overrides,
  });
}

describe('issueRows (R-31, D-10)', () => {
  it('ordina per messaggi alti, poi medi, poi bassi, poi per nome', () => {
    expect(issueRows(analysisOf()).map((row) => row.name)).toEqual([
      'FS25_AltoDue',
      'FS25_Alto',
      'FS25_Scartata',
      'FS25_MedioPari',
      'FS25_Basso',
    ]);
  });

  it('include le mod con soli avvisi a basso impatto e lascia fuori quelle senza messaggi', () => {
    const names = issueRows(analysisOf()).map((row) => row.name);
    expect(names).toContain('FS25_Basso');
    expect(names).not.toContain('FS25_Senza');
    // Le non caricate senza messaggi non sono problemi
    expect(names).not.toContain('FS25_NC_A');
  });

  it('dà un conteggio per impatto, solo per gli impatti con messaggi, dal più grave', () => {
    const rows = issueRows(analysisOf());
    expect(rows.find((row) => row.name === 'FS25_Alto')?.chips).toEqual([
      { label: 'Alto', count: 1, color: 'var(--impact-high)' },
      { label: 'Medio', count: 9, color: 'var(--impact-medium)' },
    ]);
    expect(rows.find((row) => row.name === 'FS25_Basso')?.chips).toEqual([
      { label: 'Basso', count: 5, color: 'var(--impact-low)' },
    ]);
  });

  it('segna lo stato di una scartata e nessuno per una mod attiva', () => {
    const rows = issueRows(analysisOf());
    expect(rows.find((row) => row.name === 'FS25_Scartata')?.statusLabel).toBe('Scartata');
    expect(rows.find((row) => row.name === 'FS25_Alto')?.statusLabel).toBeNull();
  });

  it('non cambia l’ordine dell’analisi ricevuta', () => {
    const analysis = analysisOf();
    const before = analysis.mods.reports.map((r) => r.name);
    issueRows(analysis);
    notAddedRows(analysis, 'non-caricata');
    expect(analysis.mods.reports.map((r) => r.name)).toEqual(before);
  });
});

describe('notAddedRows (R-32)', () => {
  it('divide scartate e non caricate e dà il motivo solo alle scartate', () => {
    const discarded = notAddedRows(analysisOf(), 'scartata');
    expect(discarded).toEqual([
      {
        name: 'FS25_Scartata',
        version: null,
        reason: 'Mod senza titolo: non caricata',
        inSavegame: false,
        hasLog: true,
        searchText: 'fs25_scartata',
      },
    ]);
    expect(notAddedRows(analysisOf(), 'non-caricata').every((row) => row.reason === null)).toBe(
      true,
    );
  });

  it('mette per prime le mod che il salvataggio ha ma il server non usa, poi per nome', () => {
    expect(notAddedRows(analysisOf(), 'non-caricata').map((row) => row.name)).toEqual([
      'FS25_NC_Salvata',
      'FS25_NC_A',
      'FS25_NC_Z',
    ]);
  });

  it('propone il link al Log solo per le mod che hanno messaggi', () => {
    const rows = notAddedRows(analysisOf(), 'non-caricata');
    expect(rows.find((row) => row.name === 'FS25_NC_A')?.hasLog).toBe(true);
    expect(rows.find((row) => row.name === 'FS25_NC_Z')?.hasLog).toBe(false);
  });

  it('con il salvataggio non letto `inSavegame` resta null e l’ordine è quello per nome', () => {
    const unread = analysisOf({
      savegameRead: false,
      mods: {
        presentCount: 3,
        addedCount: 0,
        dlcCount: 0,
        reports: [
          report('FS25_B', {}, { status: 'non-caricata' }),
          report('FS25_A', {}, { status: 'non-caricata' }),
        ],
      },
    });
    const rows = notAddedRows(unread, 'non-caricata');
    expect(rows.map((row) => row.name)).toEqual(['FS25_A', 'FS25_B']);
    expect(rows.every((row) => row.inSavegame === null)).toBe(true);
  });
});

describe('conflictRows (R-33)', () => {
  const hints = [
    conflict({ kind: 'FS22', mods: ['FS25_Basso'], confidence: 'media', detail: 'Nome FS22.' }),
    conflict({ kind: 'SPECIALIZZAZIONE_DOPPIA', mods: ['FS25_X'], confidence: 'bassa' }),
    conflict({ kind: 'DUPLICATO', mods: ['FS25_NC_A', 'FS25_Scartata'], confidence: 'alta' }),
    conflict({ kind: 'RICHIESTA_ASSENTE', mods: ['FS25_Y'], confidence: 'alta' }),
    conflict({ kind: 'STACK_ALTRA_MOD', mods: ['FS25_Z', 'FS25_Alto'], confidence: 'media' }),
  ];

  it('ordina dalla più alla meno affidabile e, a pari grado, lascia l’ordine dell’API', () => {
    const rows = conflictRows(analysisOf({ conflicts: hints }));
    expect(rows.map((row) => `${row.confidence}:${row.kind}`)).toEqual([
      'alta:Mod presente più volte',
      'alta:Mod richiesta ma assente',
      'media:Mod per FS22',
      'media:Errore nel codice di un’altra mod',
      'bassa:Funzione registrata due volte',
    ]);
  });

  it('dice per ogni mod dell’indizio se ha messaggi nel Log', () => {
    const [duplicate] = conflictRows(analysisOf({ conflicts: hints }));
    expect(duplicate?.mods).toEqual([
      { name: 'FS25_NC_A', hasLog: true },
      { name: 'FS25_Scartata', hasLog: true },
    ]);
    const [, missing] = conflictRows(analysisOf({ conflicts: hints }));
    expect(missing?.mods).toEqual([{ name: 'FS25_Y', hasLog: false }]);
  });

  it('non inventa indizi: senza conflitti l’elenco è vuoto', () => {
    expect(conflictRows(analysisOf({ conflicts: [] }))).toEqual([]);
  });
});

describe('ricerca e filtro delle liste (D-99)', () => {
  const named = analysisOf({
    mods: {
      presentCount: 3,
      addedCount: 3,
      dlcCount: 0,
      reports: [
        report('FS25_Trattore', { alto: 1, basso: 2 }, { title: 'Città Rossa' }),
        report('FS25_Rimorchio', { medio: 4 }),
        report('FS25_Aratro', { basso: 1 }, { status: 'non-caricata' }),
      ],
    },
    conflicts: [
      conflict({ mods: ['FS25_Trattore', 'FS25_Assente'] }),
      conflict({ kind: 'FS22', mods: ['FS25_Rimorchio'] }),
    ],
  });
  const names = (query: string): string[] =>
    searchRows(issueRows(named), query).map((row) => row.name);

  it('cerca per titolo o nome tecnico, senza maiuscole né accenti', () => {
    expect(names('citta')).toEqual(['FS25_Trattore']);
    expect(names('RIMOR')).toEqual(['FS25_Rimorchio']);
  });

  it('una ricerca vuota o di soli spazi tiene tutte le righe', () => {
    expect(names('')).toHaveLength(3);
    expect(names('   ')).toHaveLength(3);
  });

  it('vale anche per le mod non aggiunte', () => {
    expect(searchRows(notAddedRows(named, 'non-caricata'), 'aratro')).toHaveLength(1);
    expect(searchRows(notAddedRows(named, 'non-caricata'), 'trattore')).toHaveLength(0);
  });

  it('un indizio si trova con il nome o il titolo di una sua mod, anche se il log non la elenca', () => {
    const found = (query: string): string[] =>
      searchRows(conflictRows(named), query).map((row) => row.kind);

    expect(found('città')).toEqual(['Mod presente più volte']);
    expect(found('assente')).toEqual(['Mod presente più volte']);
    expect(found('rimorchio')).toEqual(['Mod per FS22']);
  });

  it('«Impatto» tiene le mod con almeno un messaggio di quel tipo; «tutte» le tiene tutte', () => {
    const rows = issueRows(named);
    const withImpact = (impact: Parameters<typeof issuesWithImpact>[1]): string[] =>
      issuesWithImpact(rows, impact).map((row) => row.name);

    expect(withImpact('tutte')).toHaveLength(3);
    expect(withImpact('alto')).toEqual(['FS25_Trattore']);
    expect(withImpact('medio')).toEqual(['FS25_Rimorchio']);
    expect(withImpact('basso')).toEqual(['FS25_Trattore', 'FS25_Aratro']);
  });
});

describe('modsWithMessages', () => {
  it('prende le mod dei gruppi e ignora «Gioco / sconosciuta»', () => {
    expect([...modsWithMessages(analysisOf())].sort()).toEqual(['FS25_NC_A', 'FS25_Scartata']);
  });
});

describe('plural', () => {
  it('sceglie singolare o plurale', () => {
    expect(plural(1, 'scartata', 'scartate')).toBe('1 scartata');
    expect(plural(0, 'scartata', 'scartate')).toBe('0 scartate');
    expect(plural(12, 'non caricata', 'non caricate')).toBe('12 non caricate');
  });
});
