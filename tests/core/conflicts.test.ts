// Indizi di conflitto (T-26; R-33, D-09, D-70; 02-design.md §5.5). Un gruppo di test per tipo, sui fixture del 28/10.
// Dove i fixture hanno 0 casi (DUPLICATO per hash, RICHIESTA_ASSENTE) si usano piccole modifiche, dichiarate nel test.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ConflictHint } from '../../shared/api-types';
import { attributeMessages } from '../../core/log/attribute';
import { findConflicts } from '../../core/log/conflicts';
import { buildInventory } from '../../core/log/inventory';
import { tokenizeLog } from '../../core/log/tokenize';
import { parseSavegame, type ParsedSavegame } from '../../core/savegame/parse-savegame';
import { itemAt } from '../support/item-at';

const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
const read = (name: string): string => readFileSync(join(fixtures, name)).toString('utf8');
const LOG_2354 = read('log_2026-10-28_23-54-48.txt');
const LOG_2219 = read('log_2026-10-28_22-19-16.txt');
const SAVEGAME_XML = read('careerSavegame.xml');
const SAVEGAME = parseSavegame(SAVEGAME_XML);

/** Gli indizi di un log, con il salvataggio dato (o `null`: non letto). */
function conflictsOf(logText: string, savegame: ParsedSavegame | null = SAVEGAME): ConflictHint[] {
  const { messages } = tokenizeLog(logText);
  const inventory = buildInventory(messages);
  const attributions = attributeMessages(messages, inventory);
  return findConflicts({ messages, attributions, inventory, savegame });
}

const ofKind = (hints: readonly ConflictHint[], kind: ConflictHint['kind']): ConflictHint[] =>
  hints.filter((hint) => hint.kind === kind);

/** Un piccolo log inventato: `Available mod`, le righe date e (se serve) `adding mod`. */
function miniLog(lines: readonly string[]): string {
  return lines.join('\n') + '\n';
}
const HASH_A = 'a'.repeat(32);
const HASH_B = 'b'.repeat(32);
const available = (name: string, hash = HASH_A): string =>
  `Available mod: (Hash: ${hash}) (Version: 1.0.0.0) ${name}`;
const adding = (name: string, title: string, author: string, hash = HASH_A): string =>
  `2026-10-28 23:56:10.000      adding mod ${title};1.0.0.0;${author};${name} ${hash}`;
const savegameWith = (...mods: { name: string; required?: boolean }[]): ParsedSavegame => ({
  mods: mods.map(({ name, required = false }) => ({
    name,
    title: name,
    version: '1.0.0.0',
    required,
    hash: HASH_A,
    isDlc: name.startsWith('pdlc_'),
  })),
});

describe('findConflicts: DUPLICATO', () => {
  it('sui fixture: 8 gruppi con lo stesso titolo e autore (media), nessuno con lo stesso hash', () => {
    const hints = ofKind(conflictsOf(LOG_2354), 'DUPLICATO');
    expect(hints).toHaveLength(8);
    expect(hints.every((hint) => hint.confidence === 'media')).toBe(true);
    expect(hints.map((hint) => hint.mods)).toContainEqual([
      'FS25_BunkerSiloModularSet',
      'FS25_TrinceaBGA',
      'FS25_TrinceaStalla',
    ]);
    expect(hints.map((hint) => hint.mods)).toContainEqual(['FS25_bin200', 'FS25_SILOS200']);
  });

  it('dà gli stessi 8 gruppi nell’altro log', () => {
    expect(ofKind(conflictsOf(LOG_2219), 'DUPLICATO')).toHaveLength(8);
  });

  it('il dettaglio dice titolo, mod e perché è solo un indizio', () => {
    const hint = ofKind(conflictsOf(LOG_2354), 'DUPLICATO').find((h) =>
      h.mods.includes('FS25_bin200'),
    );
    expect(hint?.detail).toContain('«FS25_bin200» e «FS25_SILOS200»');
    expect(hint?.detail).toContain('stesso titolo');
    expect(hint?.detail).toContain('possono essere');
  });

  it('stesso hash con nomi diversi: alta, e non si ripete come «stesso titolo» (modifica ai fixture)', () => {
    const hashOfModern =
      /Available mod: \(Hash: ([0-9a-f]+)\) \(Version: [^)]*\) FS25_pigShedModern\r?$/m.exec(
        LOG_2354,
      )?.[1];
    expect(hashOfModern).toBeDefined();
    const edited = LOG_2354.replace(
      /(Available mod: \(Hash: )[0-9a-f]+(\) \(Version: [^)]*\) FS25_pigSheds\r?$)/m,
      `$1${hashOfModern ?? ''}$2`,
    );
    const hints = ofKind(conflictsOf(edited), 'DUPLICATO');
    const high = hints.filter((hint) => hint.confidence === 'alta');
    expect(high.map((hint) => hint.mods)).toEqual([['FS25_pigShedModern', 'FS25_pigSheds']]);
    expect(itemAt(high, 0).detail).toContain('stesso file');
    // Il gruppo «stesso titolo» di quelle due mod è già coperto dall'indizio alto: restano gli altri 7
    expect(hints.filter((hint) => hint.confidence === 'media')).toHaveLength(7);
  });

  it('non considera le mod senza titolo né i DLC', () => {
    const log = miniLog([
      available('FS25_A'),
      available('FS25_B', HASH_B),
      available('pdlc_c', 'c'.repeat(32)),
      adding('FS25_A', '', 'Autore'),
      adding('FS25_B', '', 'Autore', HASH_B),
      adding('pdlc_c', 'Stesso', 'GIANTS Software'),
      adding('pdlc_d', 'Stesso', 'GIANTS Software'),
    ]);
    expect(ofKind(conflictsOf(log, null), 'DUPLICATO')).toEqual([]);
  });
});

describe('findConflicts: FS22', () => {
  it('sui fixture: una mod con il prefisso FS22_ (media), aggiunta dal server', () => {
    const hints = ofKind(conflictsOf(LOG_2354), 'FS22');
    expect(hints).toEqual([
      expect.objectContaining({
        mods: ['FS22_FendtFavoritSeries'],
        confidence: 'media',
        detail: expect.stringContaining("l'ha aggiunta"),
      }),
    ]);
  });

  it('se il server non l’ha aggiunta lo dice', () => {
    const log = miniLog([available('FS22_Vecchia'), available('FS25_Nuova', HASH_B)]);
    const hint = itemAt(ofKind(conflictsOf(log, null), 'FS22'), 0);
    expect(hint.detail).toContain("non l'ha aggiunta");
  });

  it('non segnala le altre mod né i nomi che contengono FS22 senza il prefisso', () => {
    const log = miniLog([available('FS25_Fs22Style'), available('XFS22_Altro', HASH_B)]);
    expect(ofKind(conflictsOf(log, null), 'FS22')).toEqual([]);
  });
});

describe('findConflicts: STACK_ALTRA_MOD', () => {
  it.each([
    ['23:54', LOG_2354],
    ['22:19', LOG_2219],
  ])(
    'sui fixture (%s): un solo caso, SLH_smallseries con Vehicle_Years nello stack (media)',
    (_name, log) => {
      expect(ofKind(conflictsOf(log), 'STACK_ALTRA_MOD')).toEqual([
        expect.objectContaining({
          mods: ['FS25_SLH_smallseries', 'FS25_Vehicle_Years'],
          confidence: 'media',
        }),
      ]);
    },
  );

  it('il dettaglio dice quante volte la mod compare negli stack del log (può essere di passaggio, D-75)', () => {
    const hint = itemAt(ofKind(conflictsOf(LOG_2354), 'STACK_ALTRA_MOD'), 0);
    expect(hint.detail).toContain('1 messaggio attribuito a «FS25_SLH_smallseries» ha');
    expect(hint.detail).toContain('stack di 11 messaggi');
    expect(hint.detail).toContain('solo di passaggio');
  });

  const STACK_LOG = [
    available('FS25_A'),
    available('FS25_B', HASH_B),
    '2026-10-28 23:57:33.290   Warning (Z://home//profile//FS25-Profile/mods/FS25_A/x.xml): qualcosa',
    '2026-10-28 23:57:33.290 LUA call stack:',
    '  =dataS/scripts/shop/StoreItemUtil.lua:219 loadSpecsFromXML',
    '  =Z://home//profile//FS25-Profile/mods/FS25_B/b.lua:1 hook',
  ];

  it('conta ogni messaggio e dice «messaggi» al plurale', () => {
    const twice = miniLog([...STACK_LOG, ...STACK_LOG.slice(2)]);
    const hint = itemAt(ofKind(conflictsOf(twice, null), 'STACK_ALTRA_MOD'), 0);
    expect(hint.mods).toEqual(['FS25_A', 'FS25_B']);
    expect(hint.detail).toContain('2 messaggi attribuiti a «FS25_A» hanno');
  });

  it('non segnala un messaggio la cui mod è solo «probabile», senza metodo certo', () => {
    // Nessun percorso, nome o tag nel messaggio: l'unico indizio è lo stack, un metodo probabile
    const log = miniLog([
      available('FS25_A'),
      available('FS25_B', HASH_B),
      '2026-10-28 23:57:33.290   Warning: qualcosa',
      '2026-10-28 23:57:33.290 LUA call stack:',
      '  =Z://home//profile//FS25-Profile/mods/FS25_B/b.lua:1 hook',
    ]);
    expect(ofKind(conflictsOf(log, null), 'STACK_ALTRA_MOD')).toEqual([]);
  });

  it('non segnala uno stack con la sola mod del messaggio, né le righe Info', () => {
    const log = miniLog([
      available('FS25_A'),
      '2026-10-28 23:57:33.290   Warning (Z://home//profile//FS25-Profile/mods/FS25_A/x.xml): qualcosa',
      '2026-10-28 23:57:33.290 LUA call stack:',
      '  =Z://home//profile//FS25-Profile/mods/FS25_A/a.lua:1 f',
    ]);
    expect(ofKind(conflictsOf(log, null), 'STACK_ALTRA_MOD')).toEqual([]);
  });
});

describe('findConflicts: RICHIESTA_ASSENTE', () => {
  const withRequired = (name: string): ParsedSavegame =>
    parseSavegame(
      SAVEGAME_XML.replace(
        '</careerSavegame>',
        `<mod modName="${name}" title="T" version="1.0.0.0" required="true" fileHash="00"/></careerSavegame>`,
      ),
    );

  it('sui fixture: nessuno, perché la mappa richiesta (FS25_Illschwang) è tra le mod presenti', () => {
    expect(ofKind(conflictsOf(LOG_2354), 'RICHIESTA_ASSENTE')).toEqual([]);
  });

  it('una mod richiesta che il server non elenca: alta (modifica al salvataggio)', () => {
    const hints = ofKind(
      conflictsOf(LOG_2354, withRequired('FS25_MappaAssente')),
      'RICHIESTA_ASSENTE',
    );
    expect(hints).toEqual([
      expect.objectContaining({ mods: ['FS25_MappaAssente'], confidence: 'alta' }),
    ]);
    expect(itemAt(hints, 0).detail).toContain('richiede «FS25_MappaAssente»');
  });

  it('un DLC richiesto che sta solo tra gli `Available dlc` non è assente', () => {
    const dlc = itemAt(buildInventory(tokenizeLog(LOG_2354).messages).availableDlc, 0).name;
    expect(dlc.startsWith('pdlc_')).toBe(true);
    expect(ofKind(conflictsOf(LOG_2354, withRequired(dlc)), 'RICHIESTA_ASSENTE')).toEqual([]);
  });

  it('una mod non richiesta (required="false") e assente non è un indizio di questo tipo', () => {
    const hints = conflictsOf(
      miniLog([available('FS25_A')]),
      savegameWith({ name: 'FS25_Assente' }),
    );
    expect(ofKind(hints, 'RICHIESTA_ASSENTE')).toEqual([]);
  });

  it('senza nessuna riga `Available mod` il log non ha l’inventario: non si può dire', () => {
    const hints = conflictsOf(
      miniLog(['Info: niente']),
      savegameWith({ name: 'FS25_X', required: true }),
    );
    expect(ofKind(hints, 'RICHIESTA_ASSENTE')).toEqual([]);
  });
});

describe('findConflicts: NON_CARICATA_NEL_SALVATAGGIO', () => {
  const notLoaded = (log: string): string[] =>
    buildInventory(tokenizeLog(log).messages)
      .notAdded.filter((entry) => entry.status === 'non-caricata')
      .map((entry) => entry.name);

  it('sui fixture: i 12 casi del 28/10 (bassa), cioè le non caricate che il salvataggio elenca', () => {
    const hints = ofKind(conflictsOf(LOG_2354), 'NON_CARICATA_NEL_SALVATAGGIO');
    expect(hints).toHaveLength(12);
    expect(hints.every((hint) => hint.confidence === 'bassa')).toBe(true);
    const wanted = new Set(SAVEGAME.mods.map((mod) => mod.name));
    expect(hints.map((hint) => hint.mods[0]).sort()).toEqual(
      notLoaded(LOG_2354)
        .filter((name) => wanted.has(name))
        .sort(),
    );
  });

  it('non segnala le mod scartate con un motivo (Missing title)', () => {
    const discarded = buildInventory(tokenizeLog(LOG_2354).messages)
      .notAdded.filter((entry) => entry.status === 'scartata')
      .map((entry) => entry.name);
    expect(discarded).toHaveLength(2);
    const withDiscarded = {
      mods: [...SAVEGAME.mods, ...savegameWith(...discarded.map((name) => ({ name }))).mods],
    };
    const hinted = ofKind(conflictsOf(LOG_2354, withDiscarded), 'NON_CARICATA_NEL_SALVATAGGIO');
    expect(hinted.map((hint) => hint.mods[0])).not.toEqual(expect.arrayContaining(discarded));
  });

  it('non segnala una mod non caricata che il salvataggio non elenca (condizione normale, R-32)', () => {
    const log = miniLog([
      available('FS25_A'),
      available('FS25_B', HASH_B),
      adding('FS25_A', 'A', 'x'),
    ]);
    const hints = conflictsOf(log, savegameWith({ name: 'FS25_A' }));
    expect(ofKind(hints, 'NON_CARICATA_NEL_SALVATAGGIO')).toEqual([]);
    const withB = conflictsOf(log, savegameWith({ name: 'FS25_A' }, { name: 'FS25_B' }));
    expect(ofKind(withB, 'NON_CARICATA_NEL_SALVATAGGIO').map((hint) => hint.mods)).toEqual([
      ['FS25_B'],
    ]);
  });

  it('non segnala una mod del salvataggio che il log non elenca affatto', () => {
    const hints = conflictsOf(
      miniLog([available('FS25_A')]),
      savegameWith({ name: 'FS25_Altrove' }),
    );
    expect(ofKind(hints, 'NON_CARICATA_NEL_SALVATAGGIO')).toEqual([]);
  });
});

describe('findConflicts: SPECIALIZZAZIONE_DOPPIA', () => {
  it('sui fixture: una per mod, 4 mod con 8 messaggi (bassa)', () => {
    const hints = ofKind(conflictsOf(LOG_2354), 'SPECIALIZZAZIONE_DOPPIA');
    expect(hints.map((hint) => hint.mods)).toEqual([
      ['FS25_Crai2'],
      ['FS25_Iveco_190_38_TurboFIX'],
      ['FS25_Pagliari_Botti'],
      ['FS25_RavizzaCargoPack'],
    ]);
    expect(hints.every((hint) => hint.confidence === 'bassa')).toBe(true);
    const messages = hints.map((hint) => Number(/; (\d+) messagg/.exec(hint.detail)?.[1]));
    expect(messages.reduce((sum, count) => sum + count, 0)).toBe(8);
  });

  it('il dettaglio elenca le funzioni registrate due volte', () => {
    const crai = itemAt(ofKind(conflictsOf(LOG_2354), 'SPECIALIZZAZIONE_DOPPIA'), 0);
    expect(crai.detail).toContain('dischargeable, foldable, woodCrusher');
  });

  it('con tanti nomi ne elenca 5 e conta gli altri', () => {
    const lines = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(
      (spec) =>
        `2026-10-28 23:56:11.349   Error: Specialization '${spec}' already exists for vehicle type 'FS25_A.tipo'!`,
    );
    const hint = itemAt(
      ofKind(
        conflictsOf(miniLog([available('FS25_A'), ...lines]), null),
        'SPECIALIZZAZIONE_DOPPIA',
      ),
      0,
    );
    expect(hint.detail).toContain('(a, b, c, d, e e altre 2; 7 messaggi)');
  });

  it('salta un tipo di veicolo che non è di una mod dell’inventario', () => {
    const log = miniLog([
      available('FS25_A'),
      "2026-10-28 23:56:11.349   Error: Specialization 'x' already exists for vehicle type 'tractor.base'!",
      "2026-10-28 23:56:11.349   Error: Specialization 'x' already exists for vehicle type 'FS25_Sconosciuta.tipo'!",
    ]);
    expect(ofKind(conflictsOf(log, null), 'SPECIALIZZAZIONE_DOPPIA')).toEqual([]);
  });
});

describe('findConflicts: insieme', () => {
  it('sui fixture dà tutti i tipi tranne RICHIESTA_ASSENTE e nessun DUPLICATO alto', () => {
    const kinds = new Set(conflictsOf(LOG_2354).map((hint) => hint.kind));
    expect([...kinds].sort()).toEqual([
      'DUPLICATO',
      'FS22',
      'NON_CARICATA_NEL_SALVATAGGIO',
      'SPECIALIZZAZIONE_DOPPIA',
      'STACK_ALTRA_MOD',
    ]);
  });

  it('ordina per affidabilità: prima alta, poi media, poi bassa', () => {
    const edited = savegameWith({ name: 'FS25_Assente', required: true });
    const log = miniLog([
      available('FS22_Vecchia'),
      available('FS25_Nuova', HASH_B),
      available('FS25_C', HASH_B),
    ]);
    const confidences = conflictsOf(log, {
      mods: [...edited.mods, ...savegameWith({ name: 'FS25_Nuova' }).mods],
    }).map((hint) => hint.confidence);
    expect(confidences).toEqual(['alta', 'alta', 'media', 'bassa']);
  });

  it('senza salvataggio mancano solo i due indizi che lo richiedono', () => {
    const without = conflictsOf(LOG_2354, null);
    const kinds = new Set(without.map((hint) => hint.kind));
    expect(kinds.has('NON_CARICATA_NEL_SALVATAGGIO')).toBe(false);
    expect(kinds.has('RICHIESTA_ASSENTE')).toBe(false);
    expect(without).toEqual(
      conflictsOf(LOG_2354).filter(
        (hint) => hint.kind !== 'NON_CARICATA_NEL_SALVATAGGIO' && hint.kind !== 'RICHIESTA_ASSENTE',
      ),
    );
  });

  it('dà lo stesso risultato con fine riga LF e CRLF', () => {
    const lf = LOG_2354.replaceAll('\r\n', '\n');
    expect(conflictsOf(lf)).toEqual(conflictsOf(LOG_2354));
  });

  it('non mette nei testi nessun nome di giocatore (P-06)', () => {
    const text = JSON.stringify(conflictsOf(LOG_2354));
    expect(text).not.toMatch(/Giocatore\d/);
  });
});
