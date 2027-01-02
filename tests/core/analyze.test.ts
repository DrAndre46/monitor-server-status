import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MAX_EXAMPLES, analyzeLog, type AnalyzeInput } from '../../core/log/analyze';
import { attributeMessages } from '../../core/log/attribute';
import { buildInventory } from '../../core/log/inventory';
import { filterNoise, NOISE_THRESHOLD } from '../../core/log/noise';
import { classifyMessage, classifyMessages } from '../../core/log/rules';
import { tokenizeLog } from '../../core/log/tokenize';
import { parseSavegame, type ParsedSavegame } from '../../core/savegame/parse-savegame';
import type { Impact, LogAnalysis, MessageGroup } from '../../shared/api-types';
import { itemAt } from '../support/item-at';

// Le righe sintetiche ricalcano quelle vere dei log, con nomi di mod inventati.
// I conteggi sui due log sono ricalcolati nei test per un'altra strada (rules, attribute, inventory) e,
// dove le specs li danno (§5.3, R-30), confrontati con quelli.
const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
const readLog = (name: string): string => readFileSync(join(fixtures, name), 'utf8');

const ANALYZED_AT = new Date('2026-11-12T20:00:00.000Z');
const FILE_NAME = 'log_2026-10-28_23-54-48.txt';
const HASH = '0123456789abcdef0123456789abcdef';
const MOD_DIR = 'Z://home//profile//FS25-Profile/mods';

const available = (name: string, version = '1.0.0.0'): string =>
  `Available mod: (Hash: ${HASH}) (Version: ${version}) ${name}`;
const adding = (name: string, title: string): string =>
  `adding mod ${title};2.0.0.0;Autore Finto;${name} ${HASH}`;
/** Timestamp del log: 28/10/2026, 23:56:<secondi>.<millisecondi>. */
const at = (second: number, ms = 0): string =>
  `2026-10-28 23:56:${String(second).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;

// Intestazione di un log sintetico: due mod aggiunte, una non caricata e una scartata senza titolo
const HEADER = [
  available('FS25_Esempio', '1.2.3.4'),
  available('FS25_Altra'),
  available('FS25_Terza', '3.0.0.0'),
  available('FS25_Rotta', '9.9.9.9'),
  'Error: Missing title in mod FS25_Rotta',
  adding('FS25_Esempio', 'Titolo di Esempio'),
  adding('FS25_Altra', 'Titolo di Altra'),
];

function analyze(lines: readonly string[], overrides: Partial<AnalyzeInput> = {}): LogAnalysis {
  const text = lines.join('\n');
  return analyzeLog({
    text,
    fileName: FILE_NAME,
    sizeBytes: Buffer.byteLength(text),
    timeZone: 'UTC',
    analyzedAt: ANALYZED_AT,
    savegame: null,
    ...overrides,
  });
}

const withHeader = (...lines: string[]): LogAnalysis => analyze([...HEADER, ...lines]);

function groupOf(analysis: LogAnalysis, ruleId: string | null, mod?: string | null): MessageGroup {
  const found = analysis.groups.filter(
    (group) =>
      (group.rule?.id ?? null) === ruleId && (mod === undefined || group.attribution.mod === mod),
  );
  expect(found, `gruppi per ${String(ruleId)} / ${String(mod)}`).toHaveLength(1);
  return itemAt(found, 0);
}

// --- Messaggio di una sola mod, sintetico -------------------------------------------------------

describe('analyzeLog: campi di base', () => {
  it('riporta file, dimensione e ora dell’analisi', () => {
    const analysis = withHeader();
    expect(analysis.analyzedAt).toBe('2026-11-12T20:00:00.000Z');
    expect(analysis.file.name).toBe(FILE_NAME);
    expect(analysis.file.sizeBytes).toBe(Buffer.byteLength(HEADER.join('\n')));
  });

  it('senza salvataggio (null): savegameRead falso e inSavegame null per ogni mod (T-26)', () => {
    const analysis = withHeader(
      `${at(11)}   Error: Can't load resource '${MOD_DIR}/FS25_Esempio/a.lua'.`,
    );
    expect(analysis.savegameRead).toBe(false);
    expect(analysis.mods.reports).not.toHaveLength(0);
    expect(analysis.mods.reports.every((report) => report.inSavegame === null)).toBe(true);
  });

  it('senza salvataggio mancano solo i due indizi che lo richiedono', () => {
    const analysis = withHeader();
    const kinds = analysis.conflicts.map((hint) => hint.kind);
    expect(kinds).not.toContain('RICHIESTA_ASSENTE');
    expect(kinds).not.toContain('NON_CARICATA_NEL_SALVATAGGIO');
  });

  it('un log senza messaggi dà totali a zero e nessun gruppo', () => {
    const analysis = analyze([]);
    expect(analysis.totals).toEqual({ alto: 0, medio: 0, basso: 0, unclassified: 0 });
    expect(analysis.groups).toEqual([]);
    expect(analysis.mods).toEqual({ presentCount: 0, addedCount: 0, dlcCount: 0, reports: [] });
    expect(analysis.session).toEqual({
      startedAt: '2026-10-28T23:54:48.000Z',
      enteredGameplayAt: null,
      lastSaveAt: null,
    });
  });
});

describe('analyzeLog: sessione (R-11, R-14)', () => {
  const EVENTS = [
    `${at(0)}   Info: Starting multiplayer server game (Dedicated Server) ...`,
    `2026-10-28 23:57:36.621   Info: Entered Gameplay`,
    `2026-10-28 23:58:00.000 Giocatore1 joined the game`,
    `2026-10-29 00:10:00.100 Game saved successfully (savegame2).`,
    `2026-10-29 00:30:00.200 Giocatore1 left the game`,
    `2026-10-29 00:30:10.300 Game saved successfully (savegame2).`,
  ];

  it('ora di avvio dal nome del file, ingresso in gioco e ultimo salvataggio dal log, in ISO', () => {
    expect(analyze(EVENTS).session).toEqual({
      startedAt: '2026-10-28T23:54:48.000Z',
      enteredGameplayAt: '2026-10-28T23:57:36.621Z',
      lastSaveAt: '2026-10-29T00:30:10.300Z',
    });
  });

  it('con un altro SERVER_TIMEZONE le ore si convertono in UTC (D-71)', () => {
    const { session } = analyze(EVENTS, { timeZone: 'Europe/Rome' });
    // 28/10/2026 è ora solare in Italia: UTC+1
    expect(session).toEqual({
      startedAt: '2026-10-28T22:54:48.000Z',
      enteredGameplayAt: '2026-10-28T22:57:36.621Z',
      lastSaveAt: '2026-10-28T23:30:10.300Z',
    });
  });

  it('un nome di file che non è un log di sessione lascia startedAt a null', () => {
    expect(analyze(EVENTS, { fileName: 'altro.txt' }).session.startedAt).toBeNull();
  });

  it('senza `Entered Gameplay` (avvio in corso) e senza salvataggi i campi sono null', () => {
    const { session } = analyze([itemAt(EVENTS, 0)]);
    expect(session.enteredGameplayAt).toBeNull();
    expect(session.lastSaveAt).toBeNull();
  });

  it('eventi, Info e nomi dei giocatori non sono messaggi da spiegare (P-06)', () => {
    const analysis = analyze(EVENTS);
    expect(analysis.totals).toEqual({ alto: 0, medio: 0, basso: 0, unclassified: 0 });
    expect(analysis.groups).toEqual([]);
    expect(JSON.stringify(analysis)).not.toContain('Giocatore1');
  });
});

describe('analyzeLog: gruppi di messaggi (§5.1, passo 6)', () => {
  const CANT_LOAD = (second: number, name: string, ms = 0): string =>
    `${at(second, ms)}   Error: Can't load resource '${MOD_DIR}/${name}/a.lua'.`;

  it('raggruppa per mod, regola e livello, con conteggio e primo e ultimo orario', () => {
    const analysis = withHeader(
      CANT_LOAD(11, 'FS25_Esempio', 100),
      CANT_LOAD(12, 'FS25_Esempio', 200),
      CANT_LOAD(13, 'FS25_Altra', 300),
      CANT_LOAD(14, 'FS25_Esempio', 400),
    );
    const esempio = groupOf(analysis, 'resource-not-found', 'FS25_Esempio');
    expect(esempio.count).toBe(3);
    expect(esempio.firstAt).toBe('2026-10-28T23:56:11.100Z');
    expect(esempio.lastAt).toBe('2026-10-28T23:56:14.400Z');
    expect(groupOf(analysis, 'resource-not-found', 'FS25_Altra').count).toBe(1);
  });

  it('il livello fa parte del gruppo e ne dà l’etichetta (R-41)', () => {
    const analysis = withHeader(
      `${at(11)}   Error: Duplicate l10n entry 'x' in ${MOD_DIR}/FS25_Esempio/a.xml`,
      `${at(12)}   Warning: Duplicate l10n entry 'y' in ${MOD_DIR}/FS25_Esempio/a.xml`,
      `${at(13)}   Warning (performance): Duplicate l10n entry 'z' in ${MOD_DIR}/FS25_Esempio/a.xml`,
    );
    // Senza il gruppo dello scarto di FS25_Rotta, che sta nell'intestazione sintetica
    const levels = analysis.groups
      .filter((group) => group.rule?.id !== 'missing-title')
      .map((group) => group.level);
    expect(levels.sort()).toEqual(['Error', 'Warning', 'Warning (performance)']);
  });

  it('una riga senza livello che una regola cerca ha livello «Senza livello»', () => {
    const analysis = withHeader(
      `${at(11)} *** LOAD AREAS MISSING *** [${MOD_DIR}/FS25_Esempio/a.xml]`,
    );
    expect(groupOf(analysis, 'load-areas-missing').level).toBe('Senza livello');
    expect(analysis.totals.medio).toBe(1);
  });

  it('la regola nel gruppo è un RuleRef: senza pattern né altri campi interni', () => {
    const analysis = withHeader(CANT_LOAD(11, 'FS25_Esempio'));
    const rule = groupOf(analysis, 'resource-not-found').rule;
    expect(Object.keys(rule ?? {}).sort()).toEqual(
      ['action', 'explanation', 'id', 'impact', 'title'].sort(),
    );
    expect(rule?.impact).toBe('alto');
  });

  it('gli esempi sono al massimo 3, diversi fra loro, con il call stack', () => {
    const lines = [1, 2, 3, 4, 5].flatMap((n) => [
      `${at(10 + n)}   Error: Can't load resource '${MOD_DIR}/FS25_Esempio/f${n % 4}.lua'.`,
      `${at(10 + n)} LUA call stack:`,
      `  =${MOD_DIR}/FS25_Esempio/main.lua:${n} funzione`,
    ]);
    const examples = groupOf(withHeader(...lines), 'resource-not-found').examples;
    expect(MAX_EXAMPLES).toBe(3);
    expect(examples).toHaveLength(3);
    expect(new Set(examples.map((example) => example.text)).size).toBe(3);
    expect(itemAt(examples, 0).text).toBe(
      `Error: Can't load resource '${MOD_DIR}/FS25_Esempio/f1.lua'.`,
    );
    expect(itemAt(examples, 0).stack).toEqual([`${MOD_DIR}/FS25_Esempio/main.lua:1 funzione`]);
  });

  it('un messaggio ripetuto uguale conta ogni volta ma resta un esempio solo', () => {
    const lines = [11, 12, 13, 14].map((second) => CANT_LOAD(second, 'FS25_Esempio'));
    const group = groupOf(withHeader(...lines), 'resource-not-found');
    expect(group.count).toBe(4);
    expect(group.examples).toHaveLength(1);
  });

  it('con metodi diversi il gruppo dichiara il meno affidabile (P-09)', () => {
    const certain = CANT_LOAD(11, 'FS25_Esempio');
    // Senza nome né percorso: la mod si ricava solo dall'ultima riga `Load mod:` (metodo 4, probabile)
    const probable = `${at(30)}   Error: Can't load resource 'icona.dds'.`;
    const loads = [`${at(20)}   Load mod: FS25_Esempio`, `${at(40)}   Load mod: FS25_Altra`];
    for (const lines of [
      [certain, ...loads.slice(0, 1), probable, ...loads.slice(1)],
      [...loads.slice(0, 1), probable, certain, ...loads.slice(1)],
    ]) {
      const group = groupOf(withHeader(...lines), 'resource-not-found');
      expect(group.count).toBe(2);
      expect(group.attribution).toEqual({
        mod: 'FS25_Esempio',
        certainty: 'probabile',
        method: 'load-mod',
      });
    }
  });

  it('«Gioco / sconosciuta» ha mod, certezza e metodo a null', () => {
    const analysis = withHeader(`${at(11)}   Error: Can't load resource 'icona.dds'.`);
    expect(groupOf(analysis, 'resource-not-found').attribution).toEqual({
      mod: null,
      certainty: null,
      method: null,
    });
  });
});

describe('analyzeLog: messaggi non classificati (R-41, D-81)', () => {
  it('separa i tipi di messaggio: stesso testo con numeri diversi è un gruppo, un altro testo è un altro', () => {
    const analysis = withHeader(
      `${at(11)}   Warning: Cosa strana 12 nel punto 3`,
      `${at(12)}   Warning: Cosa strana 99 nel punto 7`,
      `${at(13)}   Warning: Un'altra cosa`,
      `${at(14)}   Error: Cosa strana 12 nel punto 3`,
    );
    const unclassified = analysis.groups.filter((group) => group.rule === null);
    expect(unclassified.map((group) => [group.level, group.count]).sort()).toEqual([
      ['Error', 1],
      ['Warning', 1],
      ['Warning', 2],
    ]);
    expect(analysis.totals.unclassified).toBe(4);
  });

  it('lo stesso testo di mod diverse resta in gruppi separati', () => {
    const analysis = withHeader(
      `${at(11)}   Warning: Cosa strana in ${MOD_DIR}/FS25_Esempio/a.xml`,
      `${at(12)}   Warning: Cosa strana in ${MOD_DIR}/FS25_Altra/a.xml`,
    );
    expect(analysis.groups.filter((group) => group.rule === null)).toHaveLength(2);
  });

  it('i gruppi non classificati stanno dopo quelli con una regola', () => {
    const analysis = withHeader(
      `${at(11)}   Warning: Cosa strana`,
      `${at(12)}   Warning (performance): qualcosa di pesante`,
    );
    // `missing-title` è lo scarto di FS25_Rotta nell'intestazione sintetica (impatto alto)
    expect(analysis.groups.map((group) => group.rule?.id ?? null)).toEqual([
      'missing-title',
      'perf-warning',
      null,
    ]);
  });
});

describe('analyzeLog: ordine dei gruppi', () => {
  it('prima l’impatto (alto, medio, basso), poi il numero di messaggi, in fondo i non classificati', () => {
    const analysis = withHeader(
      `${at(11)}   Warning: Cosa strana`,
      `${at(12)}   Warning (performance): uno`,
      `${at(13)}   Warning (performance): due`,
      `${at(14)}   Warning: Duplicated saveId 'a' in ${MOD_DIR}/FS25_Esempio/a.xml`,
      `${at(15)}   Error: Can't load resource '${MOD_DIR}/FS25_Esempio/a.lua'.`,
      `${at(16)}   Warning: Duplicated saveId 'b' in ${MOD_DIR}/FS25_Altra/a.xml`,
      `${at(17)}   Warning: Duplicated saveId 'c' in ${MOD_DIR}/FS25_Altra/b.xml`,
    );
    const order = analysis.groups.map((group) => [
      group.rule?.impact ?? null,
      group.count,
      group.attribution.mod,
    ]);
    // A pari impatto e conteggio resta l'ordine del log: lo scarto di FS25_Rotta è nell'intestazione
    expect(order).toEqual([
      ['alto', 1, 'FS25_Rotta'],
      ['alto', 1, 'FS25_Esempio'],
      ['medio', 2, 'FS25_Altra'],
      ['medio', 1, 'FS25_Esempio'],
      ['basso', 2, null],
      [null, 1, null],
    ]);
  });
});

describe('analyzeLog: mod (R-30, R-31, R-32)', () => {
  it('conta mod presenti, aggiunte e DLC aggiunti', () => {
    const dlc = `adding mod DLC finto;1.0.0.0;GIANTS Software;pdlc_finto ${HASH}`;
    const { mods } = analyze([...HEADER, dlc]);
    expect(mods).toMatchObject({ presentCount: 4, addedCount: 3, dlcCount: 1 });
  });

  it('elenca le mod con messaggi, con titolo e versione, e il conteggio per impatto', () => {
    const analysis = withHeader(
      `${at(11)}   Error: Can't load resource '${MOD_DIR}/FS25_Esempio/a.lua'.`,
      `${at(12)}   Warning: Duplicated saveId 'a' in ${MOD_DIR}/FS25_Esempio/a.xml`,
      `${at(13)}   Warning (performance): tanto pesante in ${MOD_DIR}/FS25_Esempio/b.i3d`,
    );
    const report = analysis.mods.reports.find((entry) => entry.name === 'FS25_Esempio');
    expect(report).toEqual({
      name: 'FS25_Esempio',
      title: 'Titolo di Esempio',
      version: '1.2.3.4',
      status: 'attiva',
      discardReason: null,
      inSavegame: null,
      counts: { alto: 1, medio: 1, basso: 1 },
    });
  });

  it('una mod attiva senza messaggi non compare', () => {
    const analysis = withHeader(`${at(11)}   Info: tutto bene in ${MOD_DIR}/FS25_Altra/a.xml`);
    expect(analysis.mods.reports.map((report) => report.name)).not.toContain('FS25_Altra');
  });

  it('la mod scartata ha come motivo il titolo italiano della regola, e il messaggio conta una volta sola', () => {
    const analysis = withHeader();
    const rotta = analysis.mods.reports.find((report) => report.name === 'FS25_Rotta');
    expect(rotta).toEqual({
      name: 'FS25_Rotta',
      title: null,
      version: '9.9.9.9',
      status: 'scartata',
      discardReason: 'Mod senza titolo: non caricata',
      inSavegame: null,
      counts: { alto: 1, medio: 0, basso: 0 },
    });
    // Nessun doppio conteggio (D-74): un messaggio, un solo gruppo, un solo alto
    expect(analysis.totals.alto).toBe(1);
    expect(groupOf(analysis, 'missing-title').count).toBe(1);
  });

  it('la mod non caricata e senza messaggi compare lo stesso, a zero e senza motivo', () => {
    const terza = withHeader().mods.reports.find((report) => report.name === 'FS25_Terza');
    expect(terza).toEqual({
      name: 'FS25_Terza',
      title: null,
      version: '3.0.0.0',
      status: 'non-caricata',
      discardReason: null,
      inSavegame: null,
      counts: { alto: 0, medio: 0, basso: 0 },
    });
  });

  it('i messaggi senza regola non entrano nei conteggi per impatto né fanno comparire la mod', () => {
    const analysis = withHeader(`${at(11)}   Warning: Cosa strana in ${MOD_DIR}/FS25_Altra/a.xml`);
    expect(analysis.totals.unclassified).toBe(1);
    expect(analysis.mods.reports.map((report) => report.name)).not.toContain('FS25_Altra');
  });

  it('i messaggi di «Gioco / sconosciuta» non fanno comparire nessuna mod', () => {
    const analysis = withHeader(`${at(11)}   Error: Can't load resource 'icona.dds'.`);
    expect(analysis.totals.alto).toBe(2); // quello dello scarto di FS25_Rotta e questo
    expect(analysis.mods.reports.map((report) => report.name).sort()).toEqual([
      'FS25_Rotta',
      'FS25_Terza',
    ]);
  });

  it('ordina le mod per messaggi ad alto impatto, poi medi, poi bassi, poi per nome', () => {
    const analysis = withHeader(
      `${at(11)}   Warning (performance): uno in ${MOD_DIR}/FS25_Altra/a.i3d`,
      `${at(12)}   Warning: Duplicated saveId 'a' in ${MOD_DIR}/FS25_Esempio/a.xml`,
    );
    expect(analysis.mods.reports.map((report) => report.name)).toEqual([
      'FS25_Rotta', // 1 alto
      'FS25_Esempio', // 1 medio
      'FS25_Altra', // 1 basso
      'FS25_Terza', // nessun messaggio
    ]);
  });
});

describe('analyzeLog: rumore ripetitivo (R-41, D-21)', () => {
  const NOISE = 'Current located pallets';
  const noiseLines = (count: number): string[] =>
    Array.from({ length: count }, (_value, index) => `${at(20, index % 1000)} ${NOISE} ${index}`);

  it('oltre la soglia il rumore si conta, non entra nei gruppi e ha una probabile origine', () => {
    const analysis = withHeader(
      `${at(10)}   Load mod: FS25_Altra`,
      `${at(11)}   Load mod: FS25_Esempio`,
      ...noiseLines(NOISE_THRESHOLD + 1),
      `${at(30)}   Load mod: FS25_Terza`,
    );
    expect(analysis.noise).toEqual([
      {
        pattern: `${NOISE} N`,
        lines: NOISE_THRESHOLD + 1,
        probableSource: 'FS25_Esempio',
      },
    ]);
    expect(JSON.stringify(analysis.groups)).not.toContain(NOISE);
  });

  it('sotto la soglia non c’è rumore', () => {
    expect(withHeader(...noiseLines(NOISE_THRESHOLD)).noise).toEqual([]);
  });
});

describe('analyzeLog: fine riga', () => {
  it('LF e CRLF danno la stessa analisi (R-41)', () => {
    const lines = [
      ...HEADER,
      `${at(11)}   Error: Can't load resource '${MOD_DIR}/FS25_Esempio/a.lua'.`,
      `${at(11)} LUA call stack:`,
      `  =${MOD_DIR}/FS25_Altra/b.lua:5 load`,
      `${at(12)}   Warning: Cosa strana`,
    ];
    const lf = analyze(lines);
    const crlf = analyze(lines, { text: lines.join('\r\n') });
    expect(crlf).toEqual({ ...lf, file: crlf.file });
  });
});

// --- I due log di Bisect ------------------------------------------------------------------------

/** Totali per impatto ricalcolati senza passare da `analyzeLog`: regole e basta. */
function totalsByRule(text: string): Record<Impact, number> & { unclassified: number } {
  const { classified, unclassified } = classifyMessages(tokenizeLog(text).messages);
  const totals = { alto: 0, medio: 0, basso: 0, unclassified: unclassified.length };
  for (const { rule } of classified) totals[rule.impact] += 1;
  return totals;
}

/** Messaggi con regola per mod e impatto, ricalcolati con attribuzione e regole direttamente. */
function countsByMod(text: string): Map<string, Record<Impact, number>> {
  const messages = filterNoise(tokenizeLog(text).messages).messages;
  const attributions = attributeMessages(messages, buildInventory(messages));
  const byMod = new Map<string, Record<Impact, number>>();
  messages.forEach((message, index) => {
    const rule = classifyMessage(message);
    const { mod } = itemAt(attributions, index);
    if (rule === null || mod === null) return;
    const counts = byMod.get(mod) ?? { alto: 0, medio: 0, basso: 0 };
    counts[rule.impact] += 1;
    byMod.set(mod, counts);
  });
  return byMod;
}

const LOGS = [
  {
    name: 'log_2026-10-28_23-54-48.txt',
    // §5.3: 13 alti (2 + 5 + 6), 639 medi, 386 bassi; 71 senza regola (copertura 93,6%)
    totals: { alto: 13, medio: 639, basso: 386, unclassified: 71 },
    unclassifiedGroups: 57,
    session: {
      startedAt: '2026-10-28T23:54:48.000Z',
      enteredGameplayAt: '2026-10-28T23:57:36.621Z',
      lastSaveAt: '2026-10-29T11:18:52.065Z',
    },
  },
  {
    name: 'log_2026-10-28_22-19-16.txt',
    // Come sopra, ma `traffic-spline` ha 28 messaggi invece di 14 (§5.3); 73 senza regola
    totals: { alto: 13, medio: 639, basso: 400, unclassified: 73 },
    unclassifiedGroups: 58,
    session: {
      startedAt: '2026-10-28T22:19:16.000Z',
      enteredGameplayAt: '2026-10-28T22:22:19.681Z',
      lastSaveAt: '2026-10-28T23:21:33.227Z',
    },
  },
] as const;

describe.each(LOGS)(
  'analyzeLog sul fixture $name',
  ({ name, totals, unclassifiedGroups, session }) => {
    const text = readLog(name);
    const analysis = analyzeLog({
      text,
      fileName: name,
      sizeBytes: Buffer.byteLength(text),
      timeZone: 'UTC',
      analyzedAt: ANALYZED_AT,
      savegame: null,
    });

    it('i totali per impatto sono quelli di §5.3 e quelli delle sole regole', () => {
      expect(analysis.totals).toEqual(totals);
      expect(analysis.totals).toEqual(totalsByRule(text));
    });

    it('la sessione viene dal nome del file e dal log, in ISO (UTC, V-13)', () => {
      expect(analysis.session).toEqual(session);
      expect(analysis.file).toEqual({ name, sizeBytes: Buffer.byteLength(text) });
    });

    it('non c’è rumore: nessuna riga senza livello supera la soglia (D-21)', () => {
      expect(analysis.noise).toEqual([]);
    });

    it('ogni messaggio da spiegare sta in un gruppo e in uno solo', () => {
      const grouped = analysis.groups.reduce((sum, group) => sum + group.count, 0);
      const { alto, medio, basso, unclassified } = totals;
      expect(grouped).toBe(alto + medio + basso + unclassified);
    });

    it('ogni gruppo ha da 1 a 3 esempi e una mod con certezza e metodo coerenti', () => {
      for (const group of analysis.groups) {
        expect(group.examples.length).toBeGreaterThanOrEqual(1);
        expect(group.examples.length).toBeLessThanOrEqual(MAX_EXAMPLES);
        expect(group.examples.length).toBeLessThanOrEqual(group.count);
        const { mod, certainty, method } = group.attribution;
        expect(mod === null).toBe(certainty === null && method === null);
      }
    });

    it('i gruppi senza regola sono uno per mod, livello e testo normalizzato (D-81)', () => {
      const unclassified = analysis.groups.filter((group) => group.rule === null);
      expect(unclassified).toHaveLength(unclassifiedGroups);
      expect(unclassified.reduce((sum, group) => sum + group.count, 0)).toBe(totals.unclassified);
      // Nessuna regola: vengono dopo tutte le altre
      const firstUnclassified = analysis.groups.findIndex((group) => group.rule === null);
      expect(analysis.groups.slice(firstUnclassified).every((group) => group.rule === null)).toBe(
        true,
      );
    });

    it('i gruppi con una regola vanno dall’impatto più alto al più basso, a parità per numero', () => {
      const rank: Record<Impact, number> = { alto: 0, medio: 1, basso: 2 };
      const ruled = analysis.groups.filter((group) => group.rule !== null);
      for (let i = 1; i < ruled.length; i += 1) {
        const [before, after] = [itemAt(ruled, i - 1), itemAt(ruled, i)];
        const [a, b] = [rank[before.rule?.impact ?? 'basso'], rank[after.rule?.impact ?? 'basso']];
        expect(a < b || (a === b && before.count >= after.count)).toBe(true);
      }
    });

    it('i livelli sono quelli di R-41, più «Senza livello» per LOAD AREAS MISSING', () => {
      const levels = new Set(analysis.groups.map((group) => group.level));
      expect(levels).toEqual(
        new Set([
          'Error',
          'Error (percorso)',
          'Warning',
          'Warning (percorso)',
          'Warning (performance)',
          'Senza livello',
        ]),
      );
    });

    it('primo e ultimo orario dei gruppi sono ISO UTC, mai l’ultimo prima del primo', () => {
      for (const group of analysis.groups) {
        if (group.firstAt === null || group.lastAt === null) {
          expect(group.firstAt).toBe(group.lastAt);
          continue;
        }
        expect(group.firstAt).toMatch(/^2026-10-(28|29)T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
        expect(Date.parse(group.lastAt)).toBeGreaterThanOrEqual(Date.parse(group.firstAt));
      }
    });

    it('i conteggi per mod coincidono con il ricalcolo da attribuzione e regole', () => {
      const expected = countsByMod(text);
      const reported = new Map(
        analysis.mods.reports
          .filter((report) => report.counts.alto + report.counts.medio + report.counts.basso > 0)
          .map((report) => [report.name, report.counts]),
      );
      expect(reported).toEqual(expected);
    });

    it('le mod sono ordinate per messaggi alti, poi medi, poi bassi', () => {
      const { reports } = analysis.mods;
      for (let i = 1; i < reports.length; i += 1) {
        const [a, b] = [itemAt(reports, i - 1).counts, itemAt(reports, i).counts];
        const before = [a.alto, a.medio, a.basso];
        const after = [b.alto, b.medio, b.basso];
        const firstDifference = before.findIndex((value, index) => value !== after[index]);
        expect(
          firstDifference === -1 ||
            itemAt(before, firstDifference) > itemAt(after, firstDifference),
        ).toBe(true);
      }
    });

    it('le mod non aggiunte sono tutte nell’elenco, con la versione di `Available mod`', () => {
      const inventory = buildInventory(tokenizeLog(text).messages);
      const notAdded = analysis.mods.reports.filter((report) => report.status !== 'attiva');
      expect(notAdded.map((report) => report.name).sort()).toEqual(
        inventory.notAdded.map((entry) => entry.name).sort(),
      );
      for (const report of analysis.mods.reports) {
        const entry = inventory.present.find((present) => present.name === report.name);
        expect(report.version).toBe(entry?.version);
        expect(report.inSavegame).toBeNull();
      }
      expect(analysis.mods.presentCount).toBe(inventory.counts.present);
      expect(analysis.mods.addedCount).toBe(inventory.counts.added);
      expect(analysis.mods.dlcCount).toBe(inventory.counts.addedDlc);
    });

    it('le due mod scartate per `Missing title` hanno il motivo e un messaggio ad alto impatto', () => {
      const discarded = analysis.mods.reports.filter((report) => report.status === 'scartata');
      expect(discarded.map((report) => report.name).sort()).toEqual([
        'FS25_Carri_a_coclea_Renaioli',
        'FS25_Grazioli_V1_0',
      ]);
      for (const report of discarded) {
        expect(report.discardReason).toBe('Mod senza titolo: non caricata');
        expect(report.title).toBeNull();
        expect(report.counts).toEqual({ alto: 1, medio: 0, basso: 0 });
      }
    });

    it('le mod non caricate non hanno motivo: sono una condizione normale (R-32)', () => {
      for (const report of analysis.mods.reports.filter((r) => r.status === 'non-caricata')) {
        expect(report.discardReason).toBeNull();
        expect(report.title).toBeNull();
      }
    });

    it('senza salvataggio ha solo gli indizi che vengono dal log, e savegameRead falso (T-26)', () => {
      expect(analysis.savegameRead).toBe(false);
      const kinds = new Set(analysis.conflicts.map((hint) => hint.kind));
      expect([...kinds].sort()).toEqual([
        'DUPLICATO',
        'FS22',
        'SPECIALIZZAZIONE_DOPPIA',
        'STACK_ALTRA_MOD',
      ]);
    });

    it('la risposta resta sotto qualche centinaio di KB e non contiene i nomi dei giocatori (P-06)', () => {
      const json = JSON.stringify(analysis);
      expect(json.length).toBeLessThan(400_000);
      expect(json).not.toMatch(/Giocatore\d/);
    });
  },
);

describe('analyzeLog sul log delle 23:54: conteggi di R-30', () => {
  const text = readLog('log_2026-10-28_23-54-48.txt');
  const { mods } = analyzeLog({
    text,
    fileName: 'log_2026-10-28_23-54-48.txt',
    sizeBytes: Buffer.byteLength(text),
    timeZone: 'UTC',
    analyzedAt: ANALYZED_AT,
    savegame: null,
  });

  it('995 mod presenti, 990 aggiunte di cui 9 DLC', () => {
    expect(mods).toMatchObject({ presentCount: 995, addedCount: 990, dlcCount: 9 });
  });

  it('14 mod non aggiunte: 2 scartate e 12 non caricate', () => {
    const count = (status: string): number =>
      mods.reports.filter((report) => report.status === status).length;
    expect(count('scartata')).toBe(2);
    expect(count('non-caricata')).toBe(12);
  });
});

describe('analyzeLog con SERVER_TIMEZONE diverso da UTC', () => {
  it('sposta solo le ore, non i conteggi', () => {
    const name = 'log_2026-10-28_23-54-48.txt';
    const text = readLog(name);
    const input = {
      text,
      fileName: name,
      sizeBytes: text.length,
      analyzedAt: ANALYZED_AT,
      savegame: null,
    };
    const utc = analyzeLog({ ...input, timeZone: 'UTC' });
    const rome = analyzeLog({ ...input, timeZone: 'Europe/Rome' });
    expect(rome.totals).toEqual(utc.totals);
    expect(rome.session.startedAt).toBe('2026-10-28T22:54:48.000Z');
    expect(rome.groups.length).toBe(utc.groups.length);
    const first = (analysis: LogAnalysis): string | null =>
      analysis.groups.find((group) => group.firstAt !== null)?.firstAt ?? null;
    expect(Date.parse(first(utc) ?? '') - Date.parse(first(rome) ?? '')).toBe(3_600_000);
  });
});

// --- Con il salvataggio (T-26; R-32, R-33) -----------------------------------------------------------

const savegameOf = (...mods: { name: string; required?: boolean }[]): ParsedSavegame => ({
  mods: mods.map(({ name, required = false }) => ({
    name,
    title: name,
    version: '1.0.0.0',
    required,
    hash: HASH,
    isDlc: name.startsWith('pdlc_'),
  })),
});

describe('analyzeLog con il salvataggio: inSavegame e indizi (sintetico)', () => {
  // HEADER: Esempio e Altra aggiunte, Terza non caricata, Rotta scartata (Missing title)
  const withSavegame = (savegame: ParsedSavegame, ...lines: string[]): LogAnalysis =>
    analyze([...HEADER, ...lines], { savegame });
  const reportOf = (analysis: LogAnalysis, name: string) =>
    analysis.mods.reports.find((report) => report.name === name);

  it('segna savegameRead e valorizza inSavegame, vero o falso, per ogni mod del report', () => {
    const analysis = withSavegame(
      savegameOf({ name: 'FS25_Esempio' }, { name: 'FS25_Terza' }),
      `${at(11)}   Error: Can't load resource '${MOD_DIR}/FS25_Esempio/a.lua'.`,
    );
    expect(analysis.savegameRead).toBe(true);
    expect(reportOf(analysis, 'FS25_Esempio')?.inSavegame).toBe(true); // attiva, con messaggi
    expect(reportOf(analysis, 'FS25_Terza')?.inSavegame).toBe(true); // non caricata, ma richiesta
    expect(reportOf(analysis, 'FS25_Rotta')?.inSavegame).toBe(false); // scartata, non nel salvataggio
  });

  it('una non caricata che il salvataggio non elenca ha inSavegame falso e non è un indizio (R-32)', () => {
    const analysis = withSavegame(savegameOf({ name: 'FS25_Esempio' }));
    expect(reportOf(analysis, 'FS25_Terza')?.inSavegame).toBe(false);
    expect(analysis.conflicts.map((hint) => hint.kind)).not.toContain(
      'NON_CARICATA_NEL_SALVATAGGIO',
    );
  });

  it('una non caricata che il salvataggio elenca dà l’indizio NON_CARICATA_NEL_SALVATAGGIO (bassa)', () => {
    const analysis = withSavegame(savegameOf({ name: 'FS25_Terza' }));
    expect(analysis.conflicts).toContainEqual(
      expect.objectContaining({
        kind: 'NON_CARICATA_NEL_SALVATAGGIO',
        mods: ['FS25_Terza'],
        confidence: 'bassa',
      }),
    );
  });

  it('una mod richiesta e assente dal server dà RICHIESTA_ASSENTE (alta)', () => {
    const analysis = withSavegame(savegameOf({ name: 'FS25_Mappa', required: true }));
    expect(analysis.conflicts).toContainEqual(
      expect.objectContaining({
        kind: 'RICHIESTA_ASSENTE',
        mods: ['FS25_Mappa'],
        confidence: 'alta',
      }),
    );
  });

  it('gli indizi escono ordinati per affidabilità', () => {
    const analysis = withSavegame(
      savegameOf({ name: 'FS25_Terza' }, { name: 'FS25_Mappa', required: true }),
    );
    // L'intestazione sintetica dà a tutte le mod lo stesso hash: anche un DUPLICATO alto, che qui non interessa
    expect(analysis.conflicts.map((hint) => [hint.confidence, hint.kind])).toEqual([
      ['alta', 'DUPLICATO'],
      ['alta', 'RICHIESTA_ASSENTE'],
      ['bassa', 'NON_CARICATA_NEL_SALVATAGGIO'],
    ]);
  });
});

describe.each(['log_2026-10-28_23-54-48.txt', 'log_2026-10-28_22-19-16.txt'])(
  'analyzeLog con il salvataggio del 28/10 sul fixture %s',
  (name) => {
    const text = readLog(name);
    const savegame = parseSavegame(readLog('careerSavegame.xml'));
    const wanted = new Set(savegame.mods.map((mod) => mod.name));
    const analysis = analyzeLog({
      text,
      fileName: name,
      sizeBytes: Buffer.byteLength(text),
      timeZone: 'UTC',
      analyzedAt: ANALYZED_AT,
      savegame,
    });

    it('inSavegame dice se il salvataggio richiede la mod, per ogni mod del report', () => {
      expect(analysis.savegameRead).toBe(true);
      for (const report of analysis.mods.reports) {
        expect(report.inSavegame, report.name).toBe(wanted.has(report.name));
      }
    });

    it('le non caricate nel salvataggio sono anomalie e restano 12 sul log delle 23:54, con campioni di momenti diversi', () => {
      const flagged = analysis.mods.reports.filter(
        (report) => report.status === 'non-caricata' && report.inSavegame === true,
      );
      const hints = analysis.conflicts.filter(
        (hint) => hint.kind === 'NON_CARICATA_NEL_SALVATAGGIO',
      );
      expect(hints.map((hint) => hint.mods[0]).sort()).toEqual(
        flagged.map((report) => report.name).sort(),
      );
      if (name.includes('23-54-48')) expect(hints).toHaveLength(12);
    });

    it('la mappa richiesta (FS25_Illschwang) è tra le mod presenti: nessuna RICHIESTA_ASSENTE', () => {
      expect(analysis.conflicts.map((hint) => hint.kind)).not.toContain('RICHIESTA_ASSENTE');
    });

    it('gli indizi non cambiano messaggi, totali né mod rispetto all’analisi senza salvataggio', () => {
      const without = analyzeLog({
        text,
        fileName: name,
        sizeBytes: Buffer.byteLength(text),
        timeZone: 'UTC',
        analyzedAt: ANALYZED_AT,
        savegame: null,
      });
      expect(analysis.totals).toEqual(without.totals);
      expect(analysis.groups).toEqual(without.groups);
      expect(analysis.mods.reports.map((report) => report.name)).toEqual(
        without.mods.reports.map((report) => report.name),
      );
    });

    it('la risposta resta sotto qualche centinaio di KB e senza nomi di giocatori (P-06)', () => {
      const json = JSON.stringify(analysis);
      expect(json.length).toBeLessThan(400_000);
      expect(json).not.toMatch(/Giocatore\d/);
    });
  },
);
