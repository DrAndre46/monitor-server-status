import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildInventory } from '../../core/log/inventory';
import { RULES, classifyMessage, classifyMessages, discardOf } from '../../core/log/rules';
import { tokenizeLog, type LogMessage } from '../../core/log/tokenize';
import { itemAt } from '../support/item-at';

// I conteggi attesi sui fixture sono stati ricavati a parte, con grep sul file, non dalle regole (T-20).
// Le righe sintetiche ricalcano quelle vere dei log, con nomi di mod inventati.
const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
const readLog = (name: string): string => readFileSync(join(fixtures, name), 'utf8');

const STAMP = '2026-10-28 23:56:11.338';
const MOD_PATH = 'Z://home//profile//FS25-Profile/mods/FS25_Esempio';

/** Il messaggio che il tokenizer ricava da una sola riga del log. */
function messageOf(line: string): LogMessage {
  const { messages } = tokenizeLog(line);
  expect(messages).toHaveLength(1);
  return itemAt(messages, 0);
}

const isErrorOrWarning = (message: LogMessage): boolean =>
  message.level === 'error' || message.level === 'warning';

/** Almeno una riga per regola: se si aggiunge una regola senza il suo caso, il test della tabella fallisce. */
const CASES: readonly (readonly [string, string])[] = [
  ['missing-title', 'Error: Missing title in mod FS25_Esempio'],
  [
    'resource-not-found',
    `${STAMP}   Error: Can't load resource '${MOD_PATH}/scripts/Esempio.lua'.`,
  ],
  [
    'unknown-specialization',
    `${STAMP}   Error: vehicle type 'FS25_Esempio.trattore' has unknown specialization 'FS25_Esempio.pressione!`,
  ],
  [
    'unknown-specialization',
    `${STAMP}   Error: Could not find specialization 'FS25_Esempio.fillable' for vehicle type 'FS25_Esempio.rimorchio'.`,
  ],
  [
    'spec-already-exists',
    `${STAMP}   Error: Specialization 'dischargeable' already exists for vehicle type 'FS25_Esempio.rimorchio'!`,
  ],
  [
    'missing-l10n',
    `Warning: No l10n file(s) found for prefix "languages/l10n"' (e.g. 'languages/l10nen.xml') in mod "FS25_Esempio"`,
  ],
  [
    'perf-warning',
    `${STAMP} Warning (performance): Texture '${MOD_PATH}/textures/a.png' raw format.`,
  ],
  [
    'deprecated-api',
    `${STAMP}   Error: ConfigurationUtil.registerColorConfigurationXMLPaths is not available anymore`,
  ],
  [
    'duplicate-save-id',
    `${STAMP}   Warning (${MOD_PATH}/esempio.xml): Duplicated saveId 'LARGHE' in 'wheel' configurations`,
  ],
  ['xml-not-found', `${STAMP} Error: Failed to open xml file '${MOD_PATH}/esempio.xml'.`],
  ['load-areas-missing', `${STAMP} 798641 *** LOAD AREAS MISSING *** Rimorchio di esempio`],
  [
    'backslash-path',
    `${STAMP}   Warning: backslash in filepath "wheels\\\\esempio.xml". This is not compatible with consoles`,
  ],
  [
    'duplicate-l10n',
    "Warning: Duplicate l10n entry 'configuration_exhaust' in mod 'FS25_Esempio'. Ignoring this definition.",
  ],
  [
    'traffic-spline',
    `${STAMP} Warning: abrupt change of traffic spline direction approx. at (1427.25 61.79 -374.80)`,
  ],
  ['distance-textures', `${STAMP} Error: Using too many distance textures. Maximum allowed is 255`],
  [
    'invalid-rgb-color',
    `${STAMP}   Warning (${MOD_PATH}/esempio.xml): Invalid rgb color '1 1 1 8' in 'vehicle.rimColorConfigurations.rimColorConfiguration(8)'`,
  ],
  [
    'l10n-params',
    `${STAMP}   Warning (${MOD_PATH}/esempio.xml): Unable to insert parameters into text. Invalid number of params. (0 found in string 'Standard', 1 params given in '600')`,
  ],
  [
    'xml-key-unsupported',
    `${STAMP}   Warning (${MOD_PATH}/esempio.xml): 'vehicle.base.schemaOverlay.selected#name' is not supported anymore!`,
  ],
  [
    'xml-key-unsupported',
    `${STAMP}   Warning (${MOD_PATH}/esempio.xml): 'vehicle.designMaterialConfigurations' is not supported anymore, use 'vehicle.designColorConfigurations' instead!`,
  ],
  [
    'config-not-defined',
    `${STAMP}   Warning (${MOD_PATH}/esempio.xml): Configuration name 'design' is not defined!`,
  ],
  [
    'config-index-missing',
    `${STAMP}   Warning (${MOD_PATH}/esempio.xml): Index '6' not defined for configuration 'design'!`,
  ],
  [
    'unknown-brand',
    `${STAMP}   Warning: 'ESEMPIO' is an unknown brand! Did you mean 'APE'? Using 'LIZARD' instead!`,
  ],
  [
    'moving-part-distance',
    `${STAMP}   Warning (${MOD_PATH}/esempio.xml): No max. update distance set for isActiveDirty moving part 'pistone'! Use #maxUpdateDistance attribute.`,
  ],
  [
    'material-template',
    `${STAMP}   Warning (${MOD_PATH}/esempio.xml): Material template '0 154 141' not defined for 'vehicle.baseColorConfigurations.baseColorConfiguration(0)'`,
  ],
  [
    'material-template',
    `${STAMP}   Warning (${MOD_PATH}/esempio.xml): Unable to find material template '' in 'vehicle.wheels.hubMaterial'`,
  ],
  [
    'color-parse',
    `${STAMP} dataS/scripts/vehicles/configurations/VehicleConfigurationItemColor.lua:42: Warning: Failed to parse parameter '1' into the number. (vector 'ESEMPIO_1')`,
  ],
  [
    'bale-unload-trigger',
    `${STAMP}   Warning (${MOD_PATH}/esempio.xml): UnloadingStation does not have a BaleUnloadTrigger for fillType 'SILO_CLOVER'`,
  ],
];

describe('elenco delle regole', () => {
  it('ha id unici, testi in italiano non vuoti e un impatto valido', () => {
    const ids = RULES.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of RULES) {
      expect(rule.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(rule.title.trim()).not.toBe('');
      expect(rule.explanation.trim()).not.toBe('');
      expect(rule.action.trim()).not.toBe('');
      expect(['alto', 'medio', 'basso']).toContain(rule.impact);
      // Una regola con `g` ricorderebbe la posizione fra un `test` e l'altro e salterebbe dei messaggi
      expect(rule.pattern.global).toBe(false);
    }
  });

  it('ogni regola ha almeno un caso di prova', () => {
    expect(new Set(CASES.map(([id]) => id))).toEqual(new Set(RULES.map((rule) => rule.id)));
  });

  it('solo `missing-title` scarta la mod, e il suo pattern ha il gruppo `mod`', () => {
    const discarding = RULES.filter((rule) => rule.discards === true);
    expect(discarding.map((rule) => rule.id)).toEqual(['missing-title']);
    expect(itemAt(discarding, 0).pattern.source).toContain('(?<mod>');
  });

  it('ha le 24 regole di 02-design.md §5.3 con il loro impatto (D-74)', () => {
    expect(Object.fromEntries(RULES.map((rule) => [rule.id, rule.impact]))).toEqual({
      'missing-title': 'alto',
      'resource-not-found': 'alto',
      'unknown-specialization': 'alto',
      'spec-already-exists': 'medio',
      'missing-l10n': 'basso',
      'perf-warning': 'basso',
      'deprecated-api': 'medio',
      'duplicate-save-id': 'medio',
      'xml-not-found': 'medio',
      'load-areas-missing': 'medio',
      'backslash-path': 'basso',
      'duplicate-l10n': 'basso',
      'traffic-spline': 'basso',
      'distance-textures': 'basso',
      'invalid-rgb-color': 'basso',
      'l10n-params': 'basso',
      'xml-key-unsupported': 'basso',
      'config-not-defined': 'medio',
      'config-index-missing': 'medio',
      'unknown-brand': 'basso',
      'moving-part-distance': 'basso',
      'material-template': 'basso',
      'color-parse': 'basso',
      'bale-unload-trigger': 'basso',
    });
  });
});

describe('classifyMessage', () => {
  it.each(CASES)('riconosce `%s`', (id, line) => {
    expect(classifyMessage(messageOf(line))?.id).toBe(id);
  });

  it('ogni caso di prova corrisponde a una sola regola', () => {
    for (const [id, line] of CASES) {
      const text = messageOf(line).text;
      expect(RULES.filter((rule) => rule.pattern.test(text)).map((rule) => rule.id)).toEqual([id]);
    }
  });

  it('se due regole corrispondono vince la prima dell’elenco', () => {
    // Inventato: nei fixture nessun messaggio corrisponde a due regole
    const message = messageOf(
      `${STAMP} Warning (performance): Duplicate l10n entry 'x' in mod 'y'`,
    );
    expect(classifyMessage(message)?.id).toBe('perf-warning');
  });

  it('un Error o un Warning sconosciuto non ha regola', () => {
    expect(classifyMessage(messageOf(`${STAMP} Error: Messaggio mai visto`))).toBeNull();
    expect(classifyMessage(messageOf(`${STAMP} Warning: Saving while already saving`))).toBeNull();
  });

  it('`Info` non ha regole, anche se il testo somiglia a un problema (D-74)', () => {
    const message = messageOf(`${STAMP} Info: Duplicate l10n entry 'x' in mod 'FS25_Esempio'`);
    expect(message.level).toBe('info');
    expect(classifyMessage(message)).toBeNull();
  });

  it('una riga senza livello prova solo le regole `unlevelled`', () => {
    const noLevel = messageOf(`${STAMP} Duplicated saveId 'A' in 'wheel' configurations`);
    expect(noLevel.level).toBeNull();
    expect(classifyMessage(noLevel)).toBeNull();
    // E al contrario: `LOAD AREAS MISSING` con un livello non è più la riga che il gioco scrive senza livello
    const withLevel = messageOf(`${STAMP} Warning: *** LOAD AREAS MISSING *** Rimorchio`);
    expect(classifyMessage(withLevel)).toBeNull();
  });
});

describe('classifyMessages', () => {
  it('divide in classificati e «Non classificati», e lascia fuori `Info` e le righe senza livello', () => {
    const text = [
      `${STAMP} Error: Failed to open xml file '${MOD_PATH}/a.xml'.`,
      `${STAMP} Error: Messaggio mai visto`,
      `${STAMP} Info: Loaded fruit type 'WHEAT'`,
      `${STAMP} Load mod: FS25_Esempio`,
      `${STAMP} 798641 *** LOAD AREAS MISSING *** Rimorchio`,
      `${STAMP} Warning: Saving while already saving`,
    ].join('\n');
    const { classified, unclassified } = classifyMessages(tokenizeLog(text).messages);
    expect(classified.map(({ message, rule }) => [message.line, rule.id])).toEqual([
      [1, 'xml-not-found'],
      [5, 'load-areas-missing'],
    ]);
    expect(unclassified.map((message) => message.line)).toEqual([2, 6]);
  });

  it('LF e CRLF danno la stessa classificazione', () => {
    const lines = CASES.map(([, line]) => line);
    const lf = classifyMessages(tokenizeLog(lines.join('\n')).messages);
    const crlf = classifyMessages(tokenizeLog(lines.join('\r\n')).messages);
    expect(crlf).toEqual(lf);
  });
});

describe('discardOf', () => {
  it('dà la mod scartata e la regola `missing-title`', () => {
    const discard = discardOf(messageOf('Error: Missing title in mod FS25_Esempio'));
    expect(discard?.mod).toBe('FS25_Esempio');
    expect(discard?.rule.id).toBe('missing-title');
  });

  it('non scarta nulla con i messaggi delle altre regole o senza regola', () => {
    for (const [id, line] of CASES) {
      if (id !== 'missing-title') expect(discardOf(messageOf(line))).toBeNull();
    }
    expect(discardOf(messageOf('Warning: Missing title in mod FS25_Esempio'))).toBeNull();
  });
});

// Conteggi per regola nel log delle 23:54 (grep -cE con il pattern di ogni regola; 02-design.md §5.3)
const COUNTS_2354: Record<string, number> = {
  'missing-title': 2,
  'resource-not-found': 5,
  'unknown-specialization': 6,
  'spec-already-exists': 8,
  'missing-l10n': 2,
  'perf-warning': 42,
  'deprecated-api': 440,
  'duplicate-save-id': 80,
  'xml-not-found': 49,
  'load-areas-missing': 4,
  'backslash-path': 50,
  'duplicate-l10n': 41,
  'traffic-spline': 14,
  'distance-textures': 9,
  'invalid-rgb-color': 81,
  'l10n-params': 41,
  'xml-key-unsupported': 41,
  'config-not-defined': 34,
  'config-index-missing': 24,
  'unknown-brand': 17,
  'moving-part-distance': 13,
  'material-template': 13,
  'color-parse': 12,
  'bale-unload-trigger': 10,
};

const LOGS = [
  {
    name: 'log_2026-10-28_23-54-48.txt',
    errorsAndWarnings: 1105,
    classified: 1034,
    counts: COUNTS_2354,
  },
  {
    name: 'log_2026-10-28_22-19-16.txt',
    errorsAndWarnings: 1121,
    classified: 1048,
    // Nel log delle 22:19 cambia solo la curva del traffico (28 invece di 14)
    counts: { ...COUNTS_2354, 'traffic-spline': 28 },
  },
];

describe.each(LOGS)('regole sul log $name', ({ name, errorsAndWarnings, classified, counts }) => {
  const { messages } = tokenizeLog(readLog(name));
  const result = classifyMessages(messages);
  const classifiedErrorsAndWarnings = result.classified.filter(({ message }) =>
    isErrorOrWarning(message),
  );

  it('classifica almeno l’80% dei messaggi Error e Warning (R-41)', () => {
    const total = messages.filter(isErrorOrWarning).length;
    expect(total).toBe(errorsAndWarnings);
    expect(classifiedErrorsAndWarnings).toHaveLength(classified);
    expect(classifiedErrorsAndWarnings.length / total).toBeGreaterThanOrEqual(0.8);
  });

  it('mette il resto degli Error e Warning in «Non classificati»', () => {
    expect(result.unclassified).toHaveLength(errorsAndWarnings - classified);
    expect(result.unclassified.every(isErrorOrWarning)).toBe(true);
  });

  it('dà a ogni regola il numero di messaggi contato con grep', () => {
    const found: Record<string, number> = {};
    for (const { rule } of result.classified) found[rule.id] = (found[rule.id] ?? 0) + 1;
    expect(found).toEqual(counts);
  });

  it('nessun messaggio corrisponde a due regole, quindi l’ordine non cambia il risultato', () => {
    const ambiguous = messages.filter(
      (message) => RULES.filter((rule) => rule.pattern.test(message.text)).length > 1,
    );
    expect(ambiguous).toEqual([]);
  });

  it('`Missing title` conta una volta fra i messaggi e scarta le stesse mod dell’inventario (D-74)', () => {
    const missingTitle = result.classified.filter(({ rule }) => rule.id === 'missing-title');
    const discarded = buildInventory(messages).notAdded.filter(
      (entry) => entry.status === 'scartata',
    );
    expect(missingTitle).toHaveLength(2);
    // Stesso messaggio, stessa riga: l'inventario non aggiunge un secondo conteggio, segna solo la mod
    expect(discarded.map((entry) => entry.reasonLine)).toEqual(
      missingTitle.map(({ message }) => message.line),
    );
    expect(discarded.map((entry) => entry.name)).toEqual(
      missingTitle.map(({ message }) => discardOf(message)?.mod),
    );
  });
});
