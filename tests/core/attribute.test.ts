import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Attribution, AttributionMethod } from '../../shared/api-types';
import {
  ATTRIBUTION_ORDER,
  attributeMessages,
  findClues,
  noiseSource,
} from '../../core/log/attribute';
import { buildInventory } from '../../core/log/inventory';
import { classifyMessages } from '../../core/log/rules';
import { tokenizeLog, type LogMessage } from '../../core/log/tokenize';
import { itemAt } from '../support/item-at';

// Le righe sintetiche ricalcano quelle vere dei log, con nomi di mod inventati.
// I conteggi sui fixture sono misurati con il modulo (T-21); quelli del percorso sono ricontrollati con grep.
const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
const readLog = (name: string): string => readFileSync(join(fixtures, name), 'utf8');

const HASH = '0123456789abcdef0123456789abcdef';
const MOD_DIR = 'Z://home//profile//FS25-Profile/mods';
const MODS = ['FS25_Esempio', 'FS25_Altra', 'FS25_Terza'];
const available = (name: string): string =>
  `Available mod: (Hash: ${HASH}) (Version: 1.0.0.0) ${name}`;
const HEADER = MODS.map(available);

/** Timestamp del log con i millisecondi dati: le righe a 1 ms di distanza sono «vicine» (§5.2). */
const at = (ms: number): string => `2026-10-28 23:56:11.${String(ms).padStart(3, '0')}`;

const certa = (method: AttributionMethod, mod: string): Attribution => ({
  mod,
  certainty: 'certa',
  method,
});
const probabile = (method: AttributionMethod, mod: string): Attribution => ({
  mod,
  certainty: 'probabile',
  method,
});
const UNKNOWN: Attribution = { mod: null, certainty: null, method: null };

/** Messaggi e attribuzioni di un log sintetico: l'intestazione con le mod inventate, poi le righe date. */
function attributionsOf(lines: readonly string[], header: readonly string[] = HEADER) {
  const { messages } = tokenizeLog([...header, ...lines].join('\n'));
  const inventory = buildInventory(messages);
  return { messages, inventory, attributions: attributeMessages(messages, inventory) };
}

function indexOf(messages: readonly LogMessage[], needle: string): number {
  const index = messages.findIndex((message) => message.text.includes(needle));
  expect(index, `nessun messaggio contiene «${needle}»`).toBeGreaterThanOrEqual(0);
  return index;
}

/** L'attribuzione del primo messaggio che contiene `needle`. */
function attributionOf(
  lines: readonly string[],
  needle: string,
  header: readonly string[] = HEADER,
): Attribution {
  const { messages, attributions } = attributionsOf(lines, header);
  return itemAt(attributions, indexOf(messages, needle));
}

const NO_CLUE = 'Error: g_configurationManager is not available anymore.';

describe('attributeMessages: un caso per metodo (R-42)', () => {
  it('1 · percorso: `/mods/NOME/` nel testo dà una mod certa', () => {
    const line = `${at(100)}   Error: Can't load resource '${MOD_DIR}/FS25_Esempio/scripts/a.lua'.`;
    expect(attributionOf([line], 'load resource')).toEqual(certa('percorso', 'FS25_Esempio'));
  });

  it('1 · percorso: vale anche nelle righe di continuazione', () => {
    const lines = [`${at(100)}   Warning: Invalid xml`, `  in ${MOD_DIR}/FS25_Altra/a.xml`];
    expect(attributionOf(lines, 'Invalid xml')).toEqual(certa('percorso', 'FS25_Altra'));
  });

  it('1 · percorso: una cartella che non è nell’inventario non vale', () => {
    const line = `${at(100)}   Error: Can't load resource '${MOD_DIR}/FS25_Assente/a.lua'.`;
    expect(attributionOf([line], 'load resource')).toEqual(UNKNOWN);
  });

  it.each([
    [
      "'NOME.tipo'",
      `Error: Specialization 'dischargeable' already exists for vehicle type 'FS25_Esempio.rimorchio'!`,
    ],
    [
      'in mod "NOME"',
      `Warning: No l10n file(s) found for prefix "languages/l10n"' (e.g. 'languages/l10nen.xml') in mod "FS25_Esempio"`,
    ],
    ['mod NOME', 'Error: Missing title in mod FS25_Esempio'],
  ])('2 · citazione: %s dà una mod certa', (_form, text) => {
    expect(attributionOf([`${at(100)}   ${text}`], text)).toEqual(
      certa('citazione', 'FS25_Esempio'),
    );
  });

  it('2 · citazione: conta solo la parola intera', () => {
    const lines = [
      `${at(100)}   Warning: Unknown type 'FS25_EsempioPlus.x'`,
      `${at(200)}   Warning: Unknown type 'xFS25_Esempio.x'`,
    ];
    const { messages, attributions } = attributionsOf(lines);
    expect(attributions[indexOf(messages, 'EsempioPlus')]).toEqual(UNKNOWN);
    expect(attributions[indexOf(messages, 'xFS25_Esempio')]).toEqual(UNKNOWN);
  });

  it.each(['esempio', 'FS25_ESEMPIO', 'Esempio'])(
    '3 · tag: [%s] dà una mod certa, senza maiuscole e senza `FS25_`',
    (tag) => {
      const line = `${at(100)}   Warning: [${tag}] Specialisation has been added`;
      expect(attributionOf([line], 'Specialisation')).toEqual(certa('tag', 'FS25_Esempio'));
    },
  );

  it('3 · tag: un tag che non è una mod non attribuisce', () => {
    const line = `${at(100)}   Warning: [ADS Battery Isolator] applied`;
    expect(attributionOf([line], 'applied')).toEqual(UNKNOWN);
  });

  it('3 · tag: se due mod danno lo stesso tag non attribuisce', () => {
    const header = [available('FS25_Doppia'), available('Doppia')];
    const line = `${at(100)}   Warning: [DOPPIA] applied`;
    expect(attributionOf([line], 'applied', header)).toEqual(UNKNOWN);
  });

  it('4 · load-mod: l’ultimo `Load mod:` precedente dà una mod probabile', () => {
    const lines = [
      `${at(100)}   Load mod: FS25_Esempio`,
      `${at(103)}   Error: Can't register vehicle type as its className and filename do not resolve to any valid values.`,
      `${at(106)}   Load mod: FS25_Altra`,
    ];
    expect(attributionOf(lines, 'register vehicle')).toEqual(probabile('load-mod', 'FS25_Esempio'));
  });

  it('4 · load-mod: dopo l’ultimo `Load mod:` la finestra è chiusa', () => {
    const lines = [
      `${at(100)}   Load mod: FS25_Esempio`,
      `${at(103)}   Load mod: FS25_Altra`,
      `${at(106)}   ${NO_CLUE}`,
    ];
    expect(attributionOf(lines, 'not available')).toEqual(UNKNOWN);
  });

  it('4 · load-mod: `Load dlc:` chiude la finestra fino al `Load mod:` successivo', () => {
    const lines = [
      `${at(100)}   Load mod: FS25_Esempio`,
      `${at(103)}   Load dlc: pdlc_esempioPack`,
      `${at(106)}   ${NO_CLUE}`,
      `${at(109)}   Load mod: FS25_Altra`,
      `${at(112)}   Warning: Invalid rgb color '0 0 0'`,
      `${at(115)}   Load mod: FS25_Terza`,
    ];
    const { messages, attributions } = attributionsOf(lines);
    expect(attributions[indexOf(messages, 'not available')]).toEqual(UNKNOWN);
    expect(attributions[indexOf(messages, 'rgb color')]).toEqual(
      probabile('load-mod', 'FS25_Altra'),
    );
  });

  it('4 · load-mod: un `Load mod:` con un nome fuori dall’inventario non cambia la finestra', () => {
    const lines = [
      `${at(100)}   Load mod: FS25_Esempio`,
      `${at(103)} Load mod: Screenshot Mode (v1.0.0.1) by Qualcuno`,
      `${at(106)}   ${NO_CLUE}`,
      `${at(109)}   Load mod: FS25_Altra`,
    ];
    expect(attributionOf(lines, 'not available')).toEqual(probabile('load-mod', 'FS25_Esempio'));
  });

  it('5 · vicinanza: un messaggio certo a 1 ms dà la stessa mod, probabile', () => {
    const lines = [
      `${at(500)}   Warning: backslash in filepath "a\\\\b.xml". This is not compatible with consoles`,
      `${at(501)}   Warning (${MOD_DIR}/FS25_Esempio/a.xml): Duplicated saveId 'X' in 'wheel' configurations`,
    ];
    expect(attributionOf(lines, 'backslash')).toEqual(probabile('vicinanza', 'FS25_Esempio'));
  });

  it('5 · vicinanza: a 2 ms non vale', () => {
    const lines = [
      `${at(500)}   ${NO_CLUE}`,
      `${at(502)}   Error: Missing title in mod FS25_Esempio`,
    ];
    expect(attributionOf(lines, 'not available')).toEqual(UNKNOWN);
  });

  it('5 · vicinanza: con mod diverse entro 1 ms non attribuisce', () => {
    const lines = [
      `${at(499)}   Error: Missing title in mod FS25_Esempio`,
      `${at(500)}   ${NO_CLUE}`,
      `${at(501)}   Error: Missing title in mod FS25_Altra`,
    ];
    expect(attributionOf(lines, 'not available')).toEqual(UNKNOWN);
  });

  it.each([
    ['adding mod', `adding mod Esempio;1.0.0.0;Autore;FS25_Esempio ${HASH}`],
    ['Load mod', 'Load mod: FS25_Esempio'],
  ])('5 · vicinanza: una riga `%s` allo stesso millisecondo non conta', (_kind, text) => {
    const lines = [`${at(500)}   ${text}`, `${at(500)}   ${NO_CLUE}`];
    expect(attributionOf(lines, 'not available')).toEqual(UNKNOWN);
  });

  it('5 · vicinanza: contano solo i vicini attribuiti con i metodi 1–3', () => {
    const lines = [
      `${at(500)}   Error: Index not found`,
      `${at(500)} LUA call stack:`,
      `  =${MOD_DIR}/FS25_Esempio/a.lua:5 load`,
      `${at(500)}   ${NO_CLUE}`,
    ];
    const { messages, attributions } = attributionsOf(lines);
    expect(attributions[indexOf(messages, 'Index not found')]).toEqual(
      probabile('stack', 'FS25_Esempio'),
    );
    expect(attributions[indexOf(messages, 'not available')]).toEqual(UNKNOWN);
  });

  it('6 · stack: la prima voce `/mods/NOME/` valida dà una mod probabile', () => {
    const lines = [
      `${at(700)}   Error: Index not found: 0>0|4|6|1`,
      `${at(700)} LUA call stack:`,
      '  =dataS/scripts/vehicles/Vehicle.lua:10 load',
      `  =${MOD_DIR}/FS25_Assente/a.lua:5 f`,
      `  =${MOD_DIR}/FS25_Esempio/b.lua:7 g`,
      `  =${MOD_DIR}/FS25_Altra/c.lua:9 h`,
    ];
    expect(attributionOf(lines, 'Index not found')).toEqual(probabile('stack', 'FS25_Esempio'));
  });

  it('Gioco / sconosciuta: se nessun metodo trova una mod, metodo e certezza sono null', () => {
    expect(attributionOf([`${at(100)}   ${NO_CLUE}`], 'not available')).toEqual(UNKNOWN);
  });

  it('dà un’attribuzione per messaggio, nello stesso ordine', () => {
    const { messages, attributions } = attributionsOf([`${at(100)}   ${NO_CLUE}`]);
    expect(attributions).toHaveLength(messages.length);
    // L'intestazione `Available mod: … NOME` cita la sua mod
    expect(attributions[0]).toEqual(certa('citazione', 'FS25_Esempio'));
  });
});

describe('attributeMessages: vince il primo metodo che trova una mod (R-42)', () => {
  it('l’ordine è quello di R-42', () => {
    expect(ATTRIBUTION_ORDER).toEqual([
      'percorso',
      'citazione',
      'tag',
      'load-mod',
      'vicinanza',
      'stack',
    ]);
  });

  it('percorso prima di citazione', () => {
    const line = `${at(100)}   Error: Can't load resource '${MOD_DIR}/FS25_Esempio/a.lua' for 'FS25_Altra.x'`;
    expect(attributionOf([line], 'load resource')).toEqual(certa('percorso', 'FS25_Esempio'));
  });

  it('citazione prima di tag', () => {
    const line = `${at(100)}   Warning: [altra] Unknown type 'FS25_Esempio.x'`;
    expect(attributionOf([line], 'Unknown type')).toEqual(certa('citazione', 'FS25_Esempio'));
  });

  it('tag prima di load-mod', () => {
    const lines = [
      `${at(100)}   Load mod: FS25_Altra`,
      `${at(103)}   Warning: [esempio] applied`,
      `${at(106)}   Load mod: FS25_Terza`,
    ];
    expect(attributionOf(lines, 'applied')).toEqual(certa('tag', 'FS25_Esempio'));
  });

  it('load-mod prima di vicinanza', () => {
    const lines = [
      `${at(100)}   Load mod: FS25_Esempio`,
      `${at(103)}   ${NO_CLUE}`,
      `${at(104)}   Error: Missing title in mod FS25_Altra`,
      `${at(110)}   Load mod: FS25_Terza`,
    ];
    expect(attributionOf(lines, 'not available')).toEqual(probabile('load-mod', 'FS25_Esempio'));
  });

  it('vicinanza prima di stack', () => {
    const lines = [
      `${at(500)}   Error: Index not found`,
      `${at(500)} LUA call stack:`,
      `  =${MOD_DIR}/FS25_Altra/a.lua:5 load`,
      `${at(501)}   Error: Missing title in mod FS25_Esempio`,
    ];
    expect(attributionOf(lines, 'Index not found')).toEqual(probabile('vicinanza', 'FS25_Esempio'));
  });
});

describe('findClues', () => {
  it('dice cosa trova ogni metodo, anche quando ne vince un altro', () => {
    const lines = [
      `${at(500)}   Error: Can't load resource '${MOD_DIR}/FS25_Esempio/a.lua'.`,
      `${at(500)} LUA call stack:`,
      `  =${MOD_DIR}/FS25_Altra/b.lua:5 load`,
    ];
    const { messages } = tokenizeLog([...HEADER, ...lines].join('\n'));
    const clues = findClues(messages, buildInventory(messages));
    expect(clues[indexOf(messages, 'load resource')]).toEqual({
      percorso: 'FS25_Esempio',
      citazione: 'FS25_Esempio',
      tag: null,
      'load-mod': null,
      // Il messaggio stesso non conta come proprio vicino
      vicinanza: null,
      stack: 'FS25_Altra',
    });
  });
});

describe('noiseSource (§5.1, passo 3)', () => {
  const NOISE = 'Current located pallets 12';

  function sourceOf(lines: readonly string[]): string | null {
    const { messages, inventory } = attributionsOf(lines);
    return noiseSource(messages, inventory, itemAt(messages, indexOf(messages, NOISE)).line);
  }

  it('sceglie la mod caricata più vicina alla prima ripetizione', () => {
    const lines = [
      `${at(100)}   Load mod: FS25_Altra`,
      `${at(101)}   Load mod: FS25_Esempio`,
      `${at(102)} ${NOISE}`,
      `${at(103)}   Info: pronto`,
      `${at(104)}   Load mod: FS25_Terza`,
    ];
    expect(sourceOf(lines)).toBe('FS25_Esempio');
  });

  it('a pari distanza sceglie la mod che precede', () => {
    const lines = [
      `${at(100)}   Load mod: FS25_Esempio`,
      `${at(102)} ${NOISE}`,
      `${at(104)}   Load mod: FS25_Altra`,
    ];
    expect(sourceOf(lines)).toBe('FS25_Esempio');
  });

  it('conta anche una mod citata, se è più vicina', () => {
    const lines = [
      `${at(100)}   Load mod: FS25_Esempio`,
      `${at(101)}   Info: pronto`,
      `${at(102)}   Warning: Unknown type 'FS25_Terza.x'`,
      `${at(103)} ${NOISE}`,
    ];
    expect(sourceOf(lines)).toBe('FS25_Terza');
  });

  it('ignora le righe d’inventario, che elencano le mod in blocco', () => {
    const lines = [
      `${at(100)}   Load mod: FS25_Esempio`,
      `${at(101)}   Info: pronto`,
      `${at(102)}      adding mod Altra;1.0.0.0;Autore;FS25_Altra ${HASH}`,
      `${at(103)} ${NOISE}`,
    ];
    expect(sourceOf(lines)).toBe('FS25_Esempio');
  });

  it('senza mod caricate o citate dà null', () => {
    expect(sourceOf([`${at(100)}   Info: pronto`, `${at(102)} ${NOISE}`])).toBeNull();
  });
});

/** I messaggi da spiegare (§5.3): Error, Warning e le righe senza livello che una regola cerca. */
function toExplain(messages: readonly LogMessage[]): Set<LogMessage> {
  const { classified, unclassified } = classifyMessages(messages);
  return new Set([...classified.map((entry) => entry.message), ...unclassified]);
}

const LOGS = [
  {
    name: 'log_2026-10-28_23-54-48.txt',
    total: 1109,
    counts: {
      percorso: 488,
      citazione: 48,
      tag: 0,
      'load-mod': 5,
      vicinanza: 23,
      stack: 4,
      sconosciuta: 541,
    },
    // Messaggi in cui load-mod o vicinanza trovano una mod e c'è anche un metodo certo da confrontare
    agreements: { 'load-mod': 23, vicinanza: 421 },
  },
  {
    name: 'log_2026-10-28_22-19-16.txt',
    total: 1125,
    counts: {
      percorso: 489,
      citazione: 48,
      tag: 0,
      'load-mod': 5,
      vicinanza: 16,
      stack: 4,
      sconosciuta: 563,
    },
    agreements: { 'load-mod': 23, vicinanza: 420 },
  },
] as const;

describe('attributeMessages sui log di Bisect', () => {
  for (const log of LOGS) {
    describe(log.name, () => {
      const { messages } = tokenizeLog(readLog(log.name));
      const inventory = buildInventory(messages);
      const names = new Set(inventory.present.map((entry) => entry.name));
      const explain = toExplain(messages);
      const attributions = attributeMessages(messages, inventory);
      const clues = findClues(messages, inventory);
      const explained = messages
        .map((message, index) => ({
          message,
          attribution: itemAt(attributions, index),
          clues: itemAt(clues, index),
        }))
        .filter(({ message }) => explain.has(message));

      it('conta i messaggi da spiegare per metodo', () => {
        const counts: Record<string, number> = {};
        for (const { attribution } of explained) {
          const key = attribution.method ?? 'sconosciuta';
          counts[key] = (counts[key] ?? 0) + 1;
        }
        expect(explained).toHaveLength(log.total);
        expect({ tag: 0, ...counts }).toEqual(log.counts);
      });

      it('attribuisce solo mod dell’inventario', () => {
        for (const attribution of attributions) {
          if (attribution.mod !== null) expect(names.has(attribution.mod)).toBe(true);
        }
      });

      it('un’attribuzione certa ha il nome della mod scritto nel messaggio (P-09)', () => {
        for (const { message, attribution } of explained) {
          if (attribution.certainty === 'certa') expect(message.text).toContain(attribution.mod);
        }
      });

      it('i metodi certi non indicano mai mod diverse', () => {
        for (const { clues: found } of explained) {
          const mods = new Set([found.percorso, found.citazione, found.tag].filter((mod) => mod));
          expect(mods.size).toBeLessThanOrEqual(1);
        }
      });

      it('load-mod e vicinanza non contraddicono mai i metodi certi (P-09)', () => {
        const agree = { 'load-mod': 0, vicinanza: 0 };
        for (const { clues: found } of explained) {
          const certain = found.percorso ?? found.citazione ?? found.tag;
          for (const method of ['load-mod', 'vicinanza'] as const) {
            if (certain === null || found[method] === null) continue;
            expect(found[method]).toBe(certain);
            agree[method]++;
          }
        }
        expect(agree).toEqual(log.agreements);
      });

      it('lo stack, nell’unico caso confrontabile, indica un’altra mod: per questo è l’ultimo metodo (D-75)', () => {
        const compared = explained.filter(
          ({ clues: found }) =>
            found.stack !== null && (found.percorso ?? found.citazione ?? found.tag) !== null,
        );
        expect(compared).toHaveLength(1);
        const only = itemAt(compared, 0);
        expect(only.clues.stack).not.toBe(only.attribution.mod);
        const byStack = explained.filter(({ attribution }) => attribution.method === 'stack');
        expect(new Set(byStack.map(({ attribution }) => attribution.mod))).toEqual(
          new Set(['FS25_Vehicle_Years']),
        );
      });

      it('i «not available anymore» senza percorso, nome né stack restano «Gioco / sconosciuta»', () => {
        const unknownDeprecated = explained.filter(
          ({ message, attribution }) =>
            attribution.mod === null && message.text.includes('is not available anymore'),
        );
        expect(unknownDeprecated).toHaveLength(440);
      });
    });
  }
});
