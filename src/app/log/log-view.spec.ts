import { describe, expect, it } from 'vitest';
import type { Attribution, Impact, MessageGroup } from '../../../shared/api-types';
import { UNKNOWN, group, rule } from '../core/analysis.testing';
import {
  NO_FILTERS,
  UNKNOWN_MOD,
  buildLogIndex,
  buildLogView,
  countByImpact,
  countMessages,
  describeAttribution,
  hasActiveFilters,
  levelOptions,
  modOptions,
  type LogFilterState,
} from './log-view';

const certain = (mod: string): Attribution => ({ mod, certainty: 'certa', method: 'percorso' });

// Gruppo con regola: titolo e impatto scelti dal test; mod e conteggio come nell'API
function ruled(
  mod: string | null,
  impact: Impact,
  count: number,
  overrides: Partial<MessageGroup> = {},
): MessageGroup {
  return group({
    rule: rule({ id: `${impact}-${count}`, title: `Regola ${impact} ${count}`, impact }),
    attribution: mod === null ? UNKNOWN : certain(mod),
    count,
    ...overrides,
  });
}

// Gruppo non classificato: senza regola, con il testo del primo esempio
function unclassified(mod: string | null, text: string, count = 1): MessageGroup {
  return group({
    rule: null,
    attribution: mod === null ? UNKNOWN : certain(mod),
    count,
    examples: [{ text, stack: [] }],
  });
}

const filters = (overrides: Partial<LogFilterState>): LogFilterState => ({
  ...NO_FILTERS,
  ...overrides,
});

// L'ordine è quello dell'API: impatto, poi conteggio
const GROUPS: MessageGroup[] = [
  ruled('FS25_Crai2', 'alto', 60),
  ruled('FS25_Zeta', 'alto', 60, { level: 'Warning (percorso)' }),
  ruled(null, 'alto', 5),
  ruled('FS25_Crai2', 'medio', 40, { level: 'Warning' }),
  ruled('FS25_Alfa', 'basso', 3, { level: 'Warning' }),
  unclassified('FS25_Crai2', 'Qualcosa di mai visto\nseconda riga', 7),
];

describe('buildLogIndex', () => {
  it('dà a ogni gruppo mod, titolo e impatto; una mod sconosciuta diventa «Gioco / sconosciuta»', () => {
    const index = buildLogIndex(GROUPS);

    expect(index.map((entry) => entry.mod)).toEqual([
      'FS25_Crai2',
      'FS25_Zeta',
      UNKNOWN_MOD,
      'FS25_Crai2',
      'FS25_Alfa',
      'FS25_Crai2',
    ]);
    expect(index[0]).toMatchObject({ title: 'Regola alto 60', impact: 'alto' });
  });

  it('per un non classificato il titolo è la prima riga del primo esempio e l’impatto è null', () => {
    const entry = buildLogIndex([
      unclassified('FS25_Crai2', 'Qualcosa di mai visto\nseconda riga'),
    ])[0];

    expect(entry?.title).toBe('Qualcosa di mai visto');
    expect(entry?.impact).toBeNull();
  });

  it('un non classificato senza esempi ha un titolo di riserva', () => {
    const entry = buildLogIndex([group({ rule: null, examples: [] })])[0];

    expect(entry?.title).toBe('Messaggio non classificato');
  });

  it('le chiavi sono diverse per ogni gruppo', () => {
    const keys = buildLogIndex(GROUPS).map((entry) => entry.key);

    expect(new Set(keys).size).toBe(GROUPS.length);
  });
});

describe('buildLogView · raggruppamento (R-43)', () => {
  const index = buildLogIndex(GROUPS);

  it('unisce i gruppi per mod, nell’ordine dell’API dentro ogni mod', () => {
    const crai = buildLogView(index, NO_FILTERS).find((view) => view.mod === 'FS25_Crai2');

    expect(crai?.entries.map((entry) => entry.title)).toEqual([
      'Regola alto 60',
      'Regola medio 40',
      'Qualcosa di mai visto',
    ]);
  });

  it('ordina le mod per messaggi alti, poi medi, poi bassi, poi per nome (R-31)', () => {
    const mods = buildLogView(index, NO_FILTERS).map((view) => view.mod);

    // Crai2 e Zeta hanno 60 alti, ma Crai2 ha anche 40 medi; poi la mod sconosciuta (5 alti), poi Alfa
    expect(mods).toEqual(['FS25_Crai2', 'FS25_Zeta', UNKNOWN_MOD, 'FS25_Alfa']);
  });

  it('a parità di conteggi decide il nome', () => {
    const view = buildLogView(
      buildLogIndex([ruled('FS25_B', 'alto', 4), ruled('FS25_A', 'alto', 4)]),
      NO_FILTERS,
    );

    expect(view.map((entry) => entry.mod)).toEqual(['FS25_A', 'FS25_B']);
  });

  it('conta i messaggi per impatto e i non classificati a parte', () => {
    const crai = buildLogView(index, NO_FILTERS).find((view) => view.mod === 'FS25_Crai2');

    expect(crai?.counts).toEqual({ alto: 60, medio: 40, basso: 0, unclassified: 7 });
    expect(crai?.messages).toBe(107);
  });

  it('senza gruppi non ci sono sezioni', () => {
    expect(buildLogView([], NO_FILTERS)).toEqual([]);
  });
});

describe('buildLogView · filtri (R-43)', () => {
  const index = buildLogIndex(GROUPS);
  const mods = (state: LogFilterState): string[] =>
    buildLogView(index, state).map((view) => view.mod);
  const titles = (state: LogFilterState): string[] =>
    buildLogView(index, state).flatMap((view) => view.entries.map((entry) => entry.title));

  it('per mod', () => {
    expect(mods(filters({ mod: 'FS25_Alfa' }))).toEqual(['FS25_Alfa']);
  });

  it('per «Gioco / sconosciuta»', () => {
    expect(mods(filters({ mod: UNKNOWN_MOD }))).toEqual([UNKNOWN_MOD]);
  });

  it('per impatto', () => {
    expect(titles(filters({ impact: 'medio' }))).toEqual(['Regola medio 40']);
  });

  it('«non classificati» mostra solo i gruppi senza regola; gli impatti non li mostrano mai', () => {
    expect(titles(filters({ impact: 'non-classificati' }))).toEqual(['Qualcosa di mai visto']);
    expect(titles(filters({ impact: 'alto' }))).not.toContain('Qualcosa di mai visto');
  });

  it('per livello', () => {
    expect(mods(filters({ level: 'Warning (percorso)' }))).toEqual(['FS25_Zeta']);
  });

  it('per testo cerca in titolo, spiegazione, mod, testo e stack degli esempi, senza maiuscole né accenti', () => {
    const withStack = ruled('FS25_Crai2', 'alto', 2, {
      rule: rule({ title: 'Titolo unico', explanation: 'Spiegazione dell’università' }),
      examples: [{ text: 'Testo dell’esempio', stack: ['mod.lua:12 in function Zorro'] }],
    });
    const view = (query: string): number =>
      buildLogView(buildLogIndex([withStack]), filters({ query })).length;

    expect(view('TITOLO UNICO')).toBe(1);
    expect(view('universita')).toBe(1);
    expect(view('crai2')).toBe(1);
    expect(view('esempio')).toBe(1);
    expect(view('zorro')).toBe(1);
    expect(view('non c’è')).toBe(0);
  });

  it('un testo di soli spazi non filtra', () => {
    expect(titles(filters({ query: '   ' }))).toHaveLength(GROUPS.length);
  });

  it('i filtri valgono tutti insieme', () => {
    expect(titles(filters({ mod: 'FS25_Crai2', impact: 'medio', level: 'Warning' }))).toEqual([
      'Regola medio 40',
    ]);
    expect(titles(filters({ mod: 'FS25_Alfa', impact: 'alto' }))).toEqual([]);
  });

  it('i numeri di una sezione contano solo i gruppi che passano i filtri', () => {
    const [crai] = buildLogView(index, filters({ mod: 'FS25_Crai2', impact: 'medio' }));

    expect(crai?.counts).toEqual({ alto: 0, medio: 40, basso: 0, unclassified: 0 });
  });
});

describe('countMessages', () => {
  it('somma i messaggi (non i gruppi) per impatto, con i non classificati a parte', () => {
    expect(countMessages(buildLogIndex(GROUPS))).toEqual({
      alto: 125,
      medio: 40,
      basso: 3,
      unclassified: 7,
    });
  });
});

describe('countByImpact (D-99)', () => {
  const index = buildLogIndex(GROUPS);

  it('senza filtri conta tutta l’analisi', () => {
    expect(countByImpact(index, NO_FILTERS)).toEqual(countMessages(index));
  });

  it('segue mod, livello e ricerca', () => {
    expect(countByImpact(index, filters({ mod: 'FS25_Crai2' }))).toEqual({
      alto: 60,
      medio: 40,
      basso: 0,
      unclassified: 7,
    });
    expect(countByImpact(index, filters({ mod: 'FS25_Crai2', level: 'Warning' }))).toEqual({
      alto: 0,
      medio: 40,
      basso: 0,
      unclassified: 0,
    });
    expect(countByImpact(index, filters({ query: 'mai visto' }))).toEqual({
      alto: 0,
      medio: 0,
      basso: 0,
      unclassified: 7,
    });
  });

  it('non segue l’impatto scelto: gli altri pulsanti non vanno a 0', () => {
    expect(countByImpact(index, filters({ impact: 'medio' }))).toEqual(countMessages(index));
  });
});

describe('modOptions', () => {
  const index = buildLogIndex(GROUPS);

  it('elenca le mod con i loro messaggi, nell’ordine delle sezioni', () => {
    expect(modOptions(index, NO_FILTERS)).toEqual([
      { name: 'FS25_Crai2', messages: 107 },
      { name: 'FS25_Zeta', messages: 60 },
      { name: UNKNOWN_MOD, messages: 5 },
      { name: 'FS25_Alfa', messages: 3 },
    ]);
  });

  it('segue impatto, livello e ricerca: elenca solo le mod con messaggi che passano (D-100)', () => {
    expect(modOptions(index, filters({ impact: 'medio' }))).toEqual([
      { name: 'FS25_Crai2', messages: 40 },
    ]);
    expect(modOptions(index, filters({ level: 'Warning' }))).toEqual([
      { name: 'FS25_Crai2', messages: 40 },
      { name: 'FS25_Alfa', messages: 3 },
    ]);
    expect(modOptions(index, filters({ query: 'mai visto' }))).toEqual([
      { name: 'FS25_Crai2', messages: 7 },
    ]);
  });

  it('la mod scelta non filtra il menu: le altre restano da scegliere', () => {
    expect(modOptions(index, filters({ mod: 'FS25_Alfa' }))).toEqual(modOptions(index, NO_FILTERS));
  });

  it('la mod scelta senza messaggi, anche dall’indirizzo, compare con 0', () => {
    expect(modOptions(index, filters({ mod: 'FS25_Assente' })).at(-1)).toEqual({
      name: 'FS25_Assente',
      messages: 0,
    });
    expect(modOptions(index, filters({ mod: 'FS25_Alfa', impact: 'medio' }))).toEqual([
      { name: 'FS25_Crai2', messages: 40 },
      { name: 'FS25_Alfa', messages: 0 },
    ]);
  });
});

describe('levelOptions', () => {
  it('elenca ogni livello una volta, in ordine alfabetico', () => {
    expect(levelOptions(buildLogIndex(GROUPS))).toEqual(['Error', 'Warning', 'Warning (percorso)']);
  });
});

describe('describeAttribution (R-42, P-09)', () => {
  it('dice certezza e metodo', () => {
    expect(describeAttribution(group())).toBe('certa, dal percorso del file nel messaggio');
    expect(
      describeAttribution(
        group({ attribution: { mod: 'FS25_X', certainty: 'probabile', method: 'vicinanza' } }),
      ),
    ).toBe('probabile, da una riga vicina con lo stesso orario');
  });

  it('per «Gioco / sconosciuta» non inventa né metodo né certezza', () => {
    expect(describeAttribution(group({ attribution: UNKNOWN }))).toBe(
      'Nessuna mod trovata nel messaggio',
    );
  });
});

describe('hasActiveFilters', () => {
  it('è falso senza filtri e con un testo di soli spazi, vero con uno qualsiasi', () => {
    expect(hasActiveFilters(NO_FILTERS)).toBe(false);
    expect(hasActiveFilters(filters({ query: '  ' }))).toBe(false);
    expect(hasActiveFilters(filters({ mod: 'FS25_X' }))).toBe(true);
    expect(hasActiveFilters(filters({ impact: 'basso' }))).toBe(true);
    expect(hasActiveFilters(filters({ level: 'Error' }))).toBe(true);
    expect(hasActiveFilters(filters({ query: 'x' }))).toBe(true);
  });
});
