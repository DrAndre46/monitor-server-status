import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseLogPage } from '../../core/log/parse-log-page';
import { tokenizeLog, type LogMessage, type TokenizedLog } from '../../core/log/tokenize';
import { itemAt } from '../support/item-at';

// I conteggi attesi sui fixture sono stati ricavati a parte, con grep e awk sul file, non dal tokenizer.
// I fixture hanno solo LF (il file vero del server ha CRLF) e 1192 righe di intestazione prima del primo timestamp.
const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
const readLog = (name: string): string => readFileSync(join(fixtures, name), 'utf8');
const LOG_2354 = readLog('log_2026-10-28_23-54-48.txt');
const LOG_2219 = readLog('log_2026-10-28_22-19-16.txt');
const PAGE = readFileSync(join(fixtures, 'logs-page.html'), 'utf8');

/** Etichetta dei livelli come in R-41; l'etichetta serve solo a contare nei test. */
function label(message: LogMessage): string {
  if (message.level === null) return 'senza livello';
  const name = { error: 'Error', warning: 'Warning', info: 'Info' }[message.level];
  if (message.qualifier === null) return name;
  return `${name} (${message.qualifier === 'path' ? 'percorso' : message.qualifier})`;
}

function countBy<T>(items: readonly T[], key: (item: T) => string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) counts[key(item)] = (counts[key(item)] ?? 0) + 1;
  return counts;
}

/** Quante volte ogni riga (da 1) è coperta da un messaggio o da un evento: deve essere esattamente una. */
function coverage(tokens: TokenizedLog, totalLines: number): number[] {
  const seen = new Array<number>(totalLines + 1).fill(0);
  for (const m of tokens.messages)
    for (let l = m.line; l <= m.endLine; l++) seen[l] = (seen[l] ?? NaN) + 1;
  for (const e of tokens.events) seen[e.line] = (seen[e.line] ?? NaN) + 1;
  return seen.slice(1);
}

const LOGS = [
  {
    name: 'log_2026-10-28_23-54-48.txt',
    text: LOG_2354,
    lines: 7283,
    messages: 6055,
    levels: {
      Error: 541,
      'Error (percorso)': 14,
      Warning: 142,
      'Warning (percorso)': 366,
      'Warning (performance)': 42,
      Info: 110,
      'senza livello': 4840,
    },
    events: { joined: 1, left: 0, 'lost-connection': 1, saved: 36 },
  },
  {
    name: 'log_2026-10-28_22-19-16.txt',
    text: LOG_2219,
    lines: 7466,
    messages: 6258,
    levels: {
      Error: 541,
      'Error (percorso)': 14,
      Warning: 157,
      'Warning (percorso)': 367,
      'Warning (performance)': 42,
      Info: 114,
      'senza livello': 5023,
    },
    events: { joined: 7, left: 4, 'lost-connection': 3, saved: 4 },
  },
];

describe.each(LOGS)('tokenizeLog sul fixture $name', (expected) => {
  const tokens = tokenizeLog(expected.text);

  it('conta i messaggi per livello', () => {
    expect(tokens.messages).toHaveLength(expected.messages);
    expect(countBy(tokens.messages, label)).toEqual(expected.levels);
  });

  it('separa le righe di evento dai messaggi e le conta per tipo', () => {
    expect(tokens.events).toHaveLength(Object.values(expected.events).reduce((a, b) => a + b, 0));
    expect({ left: 0, ...countBy(tokens.events, (e) => e.kind) }).toEqual(expected.events);
    const eventText = /joined the game|left the game|lost connection to the game|Game saved/;
    expect(tokens.messages.filter((m) => eventText.test(m.text))).toEqual([]);
  });

  it('non perde e non duplica nessuna riga', () => {
    const seen = coverage(tokens, expected.lines);
    expect(seen.findIndex((n) => n !== 1)).toBe(-1);
  });

  it('riconosce l’intestazione: 1192 righe senza timestamp, il resto con timestamp', () => {
    const header = tokens.messages.filter((m) => m.timestamp === null);
    expect(header).toHaveLength(1192);
    expect(Math.max(...header.map((m) => m.endLine))).toBe(1192);
    const stamped = tokens.messages.filter((m) => m.timestamp !== null);
    expect(
      stamped.every((m) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}$/.test(m.timestamp ?? '')),
    ).toBe(true);
  });

  it('unisce ai messaggi 53 call stack e 1095 voci, senza farne messaggi a sé', () => {
    const withStack = tokens.messages.filter((m) => m.stack.length > 0);
    expect(withStack).toHaveLength(53);
    expect(withStack.reduce((n, m) => n + m.stack.length, 0)).toBe(1095);
    expect(tokens.messages.some((m) => m.text.includes('LUA call stack'))).toBe(false);
    expect(tokens.messages.some((m) => m.stack.some((entry) => entry.startsWith('=')))).toBe(false);
  });

  it('riconosce 24 messaggi con tag e 7 blocchi su più righe', () => {
    expect(tokens.messages.filter((m) => m.tag !== null)).toHaveLength(24);
    const blocks = tokens.messages.filter((m) => m.text.startsWith('AdditionalGameSettings Info:'));
    expect(blocks).toHaveLength(7);
    expect(blocks.every((m) => m.timestamp !== null && m.level === null)).toBe(true);
  });

  it('dà lo stesso risultato con LF e con CRLF', () => {
    expect(tokenizeLog(expected.text.replaceAll('\n', '\r\n'))).toEqual(tokens);
  });
});

describe('tokenizeLog: righe del log delle 23:54', () => {
  const { messages, events } = tokenizeLog(LOG_2354);
  const at = (line: number): LogMessage => {
    const message = messages.find((m) => m.line === line);
    if (!message) throw new Error(`nessun messaggio alla riga ${line}`);
    return message;
  };

  it('righe dell’intestazione, senza timestamp, con e senza livello', () => {
    expect(at(254)).toEqual({
      line: 254,
      endLine: 254,
      timestamp: null,
      level: 'error',
      qualifier: null,
      tag: null,
      text: 'Error: Missing title in mod FS25_Carri_a_coclea_Renaioli',
      stack: [],
    });
    expect(at(155)).toMatchObject({ timestamp: null, level: 'warning', qualifier: null });
    expect(at(153)).toMatchObject({ timestamp: null, level: null, tag: null });
    expect(at(153).text).toMatch(/^Available mod: \(Hash: /);
    expect(at(1)).toMatchObject({ timestamp: null, level: null });
    expect(at(1).text).toMatch(/^GIANTS Engine Runtime /);
  });

  it('tag all’inizio della riga senza timestamp', () => {
    expect(at(104)).toMatchObject({
      timestamp: null,
      level: null,
      tag: 'ImageDescIndexer',
      text: '[ImageDescIndexer] Loaded 24743 imageDescs from database',
    });
  });

  it('riga con timestamp e rientro: il rientro non entra nel testo', () => {
    expect(at(1193)).toMatchObject({
      timestamp: '2026-10-28 23:56:10.054',
      level: 'info',
      qualifier: null,
      text: 'Info: Starting multiplayer server game (Dedicated Server) ...',
    });
    expect(at(2506)).toMatchObject({
      timestamp: '2026-10-28 23:56:11.338',
      level: 'error',
      text: "Error: Could not find specialization 'FS25_BossiniRA200.fillable' for vehicle type 'FS25_BossiniRA200.Bossini'.",
    });
  });

  it('righe con timestamp senza livello', () => {
    expect(at(2193)).toMatchObject({
      timestamp: '2026-10-28 23:56:10.947',
      level: null,
      text: 'Load mod: FS25_precisionFarming',
    });
    expect(at(1203)).toMatchObject({ timestamp: '2026-10-28 23:56:10.904', level: null });
    expect(at(1203).text).toMatch(/^adding mod Feret Shed;1\.0\.0\.0;MA7Studio;/);
    expect(at(2218)).toMatchObject({ level: null, tag: null });
    expect(at(2218).text).toBe('--- AdvancedMaintenance skipped --> augerWagon');
  });

  it('Warning (performance), Warning (percorso) ed Error (percorso)', () => {
    expect(at(5716)).toMatchObject({
      timestamp: '2026-10-28 23:56:49.127',
      level: 'warning',
      qualifier: 'performance',
    });
    expect(at(5716).text).toMatch(/^Warning \(performance\): Foliage lod 1 mesh 'meadow'/);
    expect(at(6288)).toMatchObject({
      timestamp: '2026-10-28 23:57:12.487',
      level: 'error',
      qualifier: 'path',
    });
    expect(at(6288).text).toMatch(
      /^Error \(Z:\/\/home\/\/profile\/\/FS25-Profile\/mods\/FS25_SameTitan145\//,
    );
  });

  it('forma `file.lua:N: Warning:` (12 righe): livello Warning, riga intera nel testo', () => {
    expect(at(4469)).toMatchObject({
      timestamp: '2026-10-28 23:56:21.210',
      level: 'warning',
      qualifier: null,
      text: "dataS/scripts/vehicles/configurations/VehicleConfigurationItemColor.lua:42: Warning: Failed to parse parameter '1' into the number. (vector 'NEWHOLLAND_BLUE3')",
    });
    const fromFile = messages.filter((m) => /^\S+\.lua:\d+: Warning:/.test(m.text));
    expect(fromFile).toHaveLength(12);
    expect(fromFile.every((m) => m.level === 'warning')).toBe(true);
  });

  it('tag con spazi, e tag dopo il livello', () => {
    expect(at(3468)).toMatchObject({ level: null, tag: 'ADS Battery Isolator' });
    expect(at(2215)).toMatchObject({
      level: 'info',
      tag: 'ADS',
      text: 'Info: [ADS] Global texts exposed: 4 key(s) into 8 of 2 i18n table(s)',
    });
    expect(at(5881)).toMatchObject({
      level: 'warning',
      qualifier: null,
      tag: 'BGA_FilltypeExtension',
    });
  });

  it('call stack unito all’Error che lo precede, senza il `=` e senza spazi', () => {
    const message = at(3472);
    expect(message).toMatchObject({
      endLine: 3480,
      level: 'error',
      timestamp: '2026-10-28 23:56:12.041',
    });
    expect(message.text).toMatch(/^Error: Function 'updateHeadRotation' already registered/);
    expect(message.stack).toEqual([
      'dataS/scripts/specialization/SpecializationUtil.lua:83 registerFunction',
      'dataS/scripts/placeables/specializations/PlaceableWindTurbine.lua:25 registerFunctions',
      'dataS/scripts/specialization/TypeManager.lua:291',
      'dataS/scripts/async/AsyncTaskManager.lua:43 runLambda',
      'dataS/scripts/async/AsyncTaskManager.lua:129 runTopTask',
      'dataS/scripts/async/AsyncTaskManager.lua:157 update',
      'dataS/scripts/main.lua:1219 update',
    ]);
    // la riga dopo lo stack apre un altro messaggio
    expect(at(3481).text).toBe("Register configuration 'baseColor'");
  });

  it('i call stack stanno su 51 Warning e 2 Error', () => {
    const owners = messages.filter((m) => m.stack.length > 0);
    expect(countBy(owners, (m) => m.level ?? 'nessuno')).toEqual({ warning: 51, error: 2 });
  });

  it('timestamp vuoto seguito da righe senza timestamp: un solo messaggio', () => {
    expect(at(5923)).toEqual({
      line: 5923,
      endLine: 5929,
      timestamp: '2026-10-28 23:56:54.256',
      level: null,
      qualifier: null,
      tag: null,
      text: [
        'AdditionalGameSettings Info: Lighting configuration loaded (Sample):',
        "  -lighting: 'Z://home//profile//FS25-Profile/modSettings/FS25_additionalGameSettings/lighting/default/lighting.xml'",
        "  -envMapBasePath: 'data/maps/mapEU/envMaps/'",
        "  -envMapTimes: '39'",
        "  -useStoreEnvMap: 'false'",
      ].join('\n'),
      stack: [],
    });
  });

  it('eventi: giocatore, riga e timestamp (anche oltre la mezzanotte)', () => {
    expect(events[0]).toEqual({
      kind: 'joined',
      line: 7198,
      timestamp: '2026-10-28 23:58:01.303',
      player: 'Giocatore3',
    });
    expect(events.find((e) => e.kind === 'lost-connection')).toEqual({
      kind: 'lost-connection',
      line: 7249,
      timestamp: '2026-10-29 00:07:38.070',
      player: 'Giocatore3',
    });
    const saved = events.filter((e) => e.kind === 'saved');
    expect(saved[0]).toEqual({
      kind: 'saved',
      line: 7245,
      timestamp: '2026-10-29 00:06:03.711',
      player: null,
    });
    expect(saved.at(-1)).toMatchObject({ line: 7283, timestamp: '2026-10-29 11:18:52.065' });
    expect(events.map((e) => e.line)).toEqual([...events.map((e) => e.line)].sort((a, b) => a - b));
  });
});

describe('tokenizeLog: eventi del log delle 22:19', () => {
  const { events } = tokenizeLog(LOG_2219);

  it('5 giocatori, uno dei quali entra 3 volte (01-requisiti.md §0)', () => {
    const joins = countBy(
      events.filter((e) => e.kind === 'joined'),
      (e) => e.player ?? '',
    );
    expect(Object.keys(joins)).toHaveLength(5);
    expect(Math.max(...Object.values(joins))).toBe(3);
    expect(joins['Giocatore1']).toBe(3);
  });
});

describe('tokenizeLog nella pipeline di T-34', () => {
  it('il testo della pagina logs.html dà gli stessi token del file del log', () => {
    expect(tokenizeLog(parseLogPage(PAGE).text)).toEqual(tokenizeLog(LOG_2354));
  });
});

const TS = '2026-10-28 23:56:11.400';
const TS2 = '2026-10-28 23:56:11.401';

/** Tokenizza e controlla che ci sia un solo messaggio e nessun evento. */
function only(text: string): LogMessage {
  const { messages, events } = tokenizeLog(text);
  expect(events).toEqual([]);
  expect(messages).toHaveLength(1);
  return itemAt(messages, 0);
}

describe('tokenizeLog: timestamp', () => {
  it('separa il timestamp dal testo e toglie il rientro', () => {
    expect(only(`${TS}   Error: boom`)).toMatchObject({
      timestamp: TS,
      level: 'error',
      text: 'Error: boom',
      line: 1,
      endLine: 1,
    });
    expect(only(`${TS} Load mod: X`)).toMatchObject({
      timestamp: TS,
      level: null,
      text: 'Load mod: X',
    });
  });

  it('una riga senza timestamp ha `timestamp: null` e il testo senza rientro', () => {
    expect(only('  Virtual Cores: 16')).toMatchObject({
      timestamp: null,
      level: null,
      text: 'Virtual Cores: 16',
    });
  });

  it('il solo timestamp dà un messaggio con testo vuoto', () => {
    expect(only(`${TS} `)).toMatchObject({ timestamp: TS, level: null, tag: null, text: '' });
    expect(only(TS)).toMatchObject({ timestamp: TS, text: '' });
  });

  it('un timestamp incompleto o attaccato al testo non è un timestamp', () => {
    for (const line of [
      '2026-10-28 23:56:11 Error: x',
      '2026-10-28 23:56:11.4 Error: x',
      `${TS}Error: x`,
      ` ${TS} Error: x`,
    ]) {
      expect(only(line)).toMatchObject({ timestamp: null, level: null });
    }
  });
});

describe('tokenizeLog: livelli', () => {
  const FORMS: [string, 'error' | 'warning' | 'info', 'performance' | 'path' | 'other' | null][] = [
    ['Error: boom', 'error', null],
    ['Warning: attenzione', 'warning', null],
    ['Info: ciao', 'info', null],
    ['Warning (performance): lento', 'warning', 'performance'],
    [
      "Warning (Z://home//profile//FS25-Profile/mods/FSN_X/a.xml): Duplicated saveId 'N'",
      'warning',
      'path',
    ],
    [
      "Error (Z://home//profile//FS25-Profile/mods/FS25_X/b.xml): Sound template 'A' not found",
      'error',
      'path',
    ],
    ['Warning (C:\\mods\\x.xml): barra rovesciata', 'warning', 'path'],
    ['Warning (Z://m/FS25_X/a (1).xml): parentesi nel percorso', 'warning', 'path'],
    ['Warning (boh): qualificatore sconosciuto', 'warning', 'other'],
    ['dataS/scripts/a/B.lua:42: Warning: Failed to parse', 'warning', null],
    ['x/y.lua:7: Error: boom', 'error', null],
  ];

  it.each(FORMS)('%s', (body, level, qualifier) => {
    // con rientro e timestamp, con il solo timestamp e senza timestamp (intestazione)
    for (const prefix of [`${TS}   `, `${TS} `, '']) {
      const message = only(prefix + body);
      expect(message).toMatchObject({ level, qualifier, tag: null, text: body });
    }
  });

  it.each([
    'Information: x',
    'Errors: x',
    'Error:x',
    'error: x',
    'WARNING: x',
    'Warning (performance) x',
    'Warning',
    'Qualcosa Error: x',
    'Load mod: Screenshot',
    'adding mod Titolo;1.0.0.0;Autore;FS25_X 0123abcd',
    'Available mod: (Hash: 0123abcd) (Version: 1.0.0.0) FS25_X',
    'Copyright (c) 2008-2026, GIANTS Software GmbH, All Rights Reserved.',
    'file con spazi.lua:3: Warning: x',
  ])('«%s» non ha livello', (body) => {
    expect(only(`${TS} ${body}`)).toMatchObject({ level: null, qualifier: null, text: body });
  });
});

describe('tokenizeLog: tag', () => {
  it('tag all’inizio del testo, con spazi e minuscole', () => {
    expect(only(`${TS} [ADS_COMPAT] FS25_X integration installed`)).toMatchObject({
      level: null,
      tag: 'ADS_COMPAT',
      text: '[ADS_COMPAT] FS25_X integration installed',
    });
    expect(only(`${TS} [ADS Battery Isolator]`)).toMatchObject({ tag: 'ADS Battery Isolator' });
    expect(only(`${TS} [RealisticFirstPerson] pronto`)).toMatchObject({
      tag: 'RealisticFirstPerson',
    });
  });

  it('tag dopo il livello', () => {
    expect(only(`${TS}   Info: [ADS] testo`)).toMatchObject({ level: 'info', tag: 'ADS' });
    expect(only(`${TS}   Warning: [BGA_X] Warning: y`)).toMatchObject({
      level: 'warning',
      tag: 'BGA_X',
      text: 'Warning: [BGA_X] Warning: y',
    });
    expect(only(`${TS} Warning (performance):   [T] lento`)).toMatchObject({
      qualifier: 'performance',
      tag: 'T',
    });
  });

  it('un tag vuoto, non chiuso o a metà riga non è un tag', () => {
    for (const body of ['[] x', '[abc x', 'x [TAG] y', 'Error: x [TAG]']) {
      expect(only(`${TS} ${body}`).tag).toBeNull();
    }
  });

  it('dopo il tag non si cerca il livello: forma mai vista nei campioni', () => {
    expect(only(`${TS} [TAG] Error: x`)).toMatchObject({ level: null, tag: 'TAG' });
  });
});

describe('tokenizeLog: eventi', () => {
  it.each([
    ['Giocatore1 joined the game', 'joined', 'Giocatore1'],
    ['Giocatore2 left the game', 'left', 'Giocatore2'],
    ['Giocatore3 lost connection to the game', 'lost-connection', 'Giocatore3'],
    ['Giocatore con spazi 4 joined the game', 'joined', 'Giocatore con spazi 4'],
    ['Game saved successfully (savegame2).', 'saved', null],
    ['Game saved successfully', 'saved', null],
  ])('«%s»', (body, kind, player) => {
    const tokens = tokenizeLog(`${TS}   ${body}`);
    expect(tokens.messages).toEqual([]);
    expect(tokens.events).toEqual([{ kind, line: 1, timestamp: TS, player }]);
  });

  it('con un livello o un tag non è un evento', () => {
    for (const body of [
      'Warning: Giocatore1 joined the game',
      'Info: Game saved successfully (savegame2).',
      '[TAG] Giocatore1 left the game',
    ]) {
      const tokens = tokenizeLog(`${TS} ${body}`);
      expect(tokens.events).toEqual([]);
      expect(tokens.messages).toHaveLength(1);
    }
  });

  it('un testo diverso dal formato non è un evento', () => {
    for (const body of [
      'Giocatore1 joined the game today',
      'joined the game',
      'Giocatore1 joined',
      'Game saved',
      'Game saved successfullyX',
      'Game saving failed',
    ]) {
      const tokens = tokenizeLog(`${TS} ${body}`);
      expect(tokens.events).toEqual([]);
      expect(tokens.messages).toHaveLength(1);
    }
  });

  it('senza timestamp non è un evento', () => {
    expect(only('Giocatore1 joined the game')).toMatchObject({ timestamp: null, level: null });
  });

  it('un evento chiude il messaggio in corso: ciò che segue non gli si attacca', () => {
    const tokens = tokenizeLog(
      [
        `${TS} Error: boom`,
        `${TS2} Giocatore1 left the game`,
        'riga dopo l’evento',
        `${TS2} LUA call stack:`,
        '  =a.lua:1 f',
      ].join('\n'),
    );
    expect(tokens.events).toEqual([
      { kind: 'left', line: 2, timestamp: TS2, player: 'Giocatore1' },
    ]);
    expect(tokens.messages).toEqual([
      {
        line: 1,
        endLine: 1,
        timestamp: TS,
        level: 'error',
        qualifier: null,
        tag: null,
        text: 'Error: boom',
        stack: [],
      },
      {
        line: 3,
        endLine: 3,
        timestamp: null,
        level: null,
        qualifier: null,
        tag: null,
        text: 'riga dopo l’evento',
        stack: [],
      },
      {
        line: 4,
        endLine: 5,
        timestamp: TS2,
        level: null,
        qualifier: null,
        tag: null,
        text: 'LUA call stack:',
        stack: ['a.lua:1 f'],
      },
    ]);
  });
});

describe('tokenizeLog: righe di continuazione', () => {
  it('le righe senza timestamp continuano il messaggio con timestamp che le precede', () => {
    const message = only([`${TS} Error: boom`, '  dettaglio', 'ancora'].join('\n'));
    expect(message).toMatchObject({
      line: 1,
      endLine: 3,
      text: 'Error: boom\n  dettaglio\nancora',
      stack: [],
    });
  });

  it('un nuovo timestamp chiude il messaggio', () => {
    const { messages } = tokenizeLog([`${TS} A`, 'a2', `${TS2} B`, 'b2'].join('\n'));
    expect(messages.map((m) => [m.line, m.endLine, m.text])).toEqual([
      [1, 2, 'A\na2'],
      [3, 4, 'B\nb2'],
    ]);
  });

  it('timestamp senza testo: il messaggio parte dalla prima riga piena e le righe vuote ai bordi spariscono', () => {
    // due righe vuote in coda, più l'a-capo finale che non conta come riga
    const message = only([`${TS} `, 'Titolo:', '  -chiave: 1', '', '', ''].join('\n'));
    expect(message).toMatchObject({
      line: 1,
      endLine: 5,
      level: null,
      text: 'Titolo:\n  -chiave: 1',
    });
  });

  it('nell’intestazione ogni riga senza timestamp sta da sola', () => {
    const { messages } = tokenizeLog(
      ['Error: a', 'Warning: b', '  CPU: x', `${TS} Info: c`, 'd'].join('\n'),
    );
    expect(messages.map((m) => [m.timestamp, m.level, m.text])).toEqual([
      [null, 'error', 'Error: a'],
      [null, 'warning', 'Warning: b'],
      [null, null, 'CPU: x'],
      [TS, 'info', 'Info: c\nd'],
    ]);
  });
});

describe('tokenizeLog: call stack', () => {
  const STACK = [
    `${TS} Error: boom`,
    `${TS} LUA call stack:`,
    '  =a.lua:1 f',
    '  =b.lua:2 ',
    '  =c.lua:3 g',
  ];

  it('le voci vanno al messaggio che precede, senza `=`, senza rientro e senza spazi finali', () => {
    const { messages } = tokenizeLog([...STACK, `${TS2} Info: dopo`].join('\n'));
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({
      line: 1,
      endLine: 5,
      text: 'Error: boom',
      stack: ['a.lua:1 f', 'b.lua:2', 'c.lua:3 g'],
    });
    expect(messages[1]).toMatchObject({ line: 6, text: 'Info: dopo', stack: [] });
  });

  it('vale per qualunque messaggio con timestamp, non solo per gli Error', () => {
    const message = only(
      [`${TS} Warning: backslash in filepath`, `${TS} LUA call stack:`, '  =a.lua:1 f'].join('\n'),
    );
    expect(message).toMatchObject({ level: 'warning', stack: ['a.lua:1 f'] });
  });

  it('senza un messaggio con timestamp prima, il call stack è un messaggio a sé', () => {
    expect(only([`${TS} LUA call stack:`, '  =a.lua:1 f'].join('\n'))).toMatchObject({
      text: 'LUA call stack:',
      stack: ['a.lua:1 f'],
    });
    const { messages } = tokenizeLog(
      ['Error: intestazione', `${TS} LUA call stack:`, '  =a.lua:1 f'].join('\n'),
    );
    expect(messages.map((m) => [m.timestamp, m.stack])).toEqual([
      [null, []],
      [TS, ['a.lua:1 f']],
    ]);
  });

  it('due call stack di fila si sommano', () => {
    const message = only(
      [...STACK.slice(0, 3), `${TS} LUA call stack:`, '  =d.lua:4 h'].join('\n'),
    );
    expect(message.stack).toEqual(['a.lua:1 f', 'd.lua:4 h']);
  });

  it('una riga `=` senza `LUA call stack:` è testo come un altro', () => {
    const message = only([`${TS} Error: boom`, '  =a.lua:1 f'].join('\n'));
    expect(message).toMatchObject({ text: 'Error: boom\n  =a.lua:1 f', stack: [] });
  });

  it('una riga che non è una voce, dopo lo stack, resta nel testo', () => {
    const message = only([...STACK.slice(0, 3), 'nota'].join('\n'));
    expect(message).toMatchObject({ text: 'Error: boom\nnota', stack: ['a.lua:1 f'], endLine: 4 });
  });
});

describe('tokenizeLog: fine riga e bordi', () => {
  const SAMPLE = [
    'Error: intestazione',
    `${TS} Error: boom`,
    `${TS} LUA call stack:`,
    '  =a.lua:1 f',
    `${TS2} `,
    'blocco',
    `${TS2} Giocatore1 joined the game`,
    `${TS2} [TAG] fine`,
  ];

  it('LF, CRLF e fine riga misti danno lo stesso risultato', () => {
    const lf = tokenizeLog(SAMPLE.join('\n'));
    // intestazione, Error con il suo stack, blocco su due righe, `[TAG]`; più l'evento di ingresso
    expect(lf.messages).toHaveLength(4);
    expect(lf.events).toHaveLength(1);
    expect(tokenizeLog(SAMPLE.join('\r\n'))).toEqual(lf);
    const mixed = SAMPLE.map((line, i) => line + (i % 2 === 0 ? '\r\n' : '\n')).join('');
    expect(tokenizeLog(mixed)).toEqual(lf);
  });

  it('l’a-capo finale non crea una riga in più, né con LF né con CRLF', () => {
    const expected = tokenizeLog(`${TS} Error: x`);
    expect(tokenizeLog(`${TS} Error: x\n`)).toEqual(expected);
    expect(tokenizeLog(`${TS} Error: x\r\n`)).toEqual(expected);
  });

  it('un testo vuoto non dà né messaggi né eventi', () => {
    expect(tokenizeLog('')).toEqual({ messages: [], events: [] });
  });

  it('i numeri di riga partono da 1 e seguono il testo', () => {
    const { messages, events } = tokenizeLog(
      ['a', 'b', `${TS} c`, 'd', `${TS} Giocatore1 joined the game`, `${TS} e`].join('\n'),
    );
    expect(messages.map((m) => [m.line, m.endLine])).toEqual([
      [1, 1],
      [2, 2],
      [3, 4],
      [6, 6],
    ]);
    expect(events.map((e) => e.line)).toEqual([5]);
  });
});
