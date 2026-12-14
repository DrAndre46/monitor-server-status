// Tabella dei comandi per stato (R-44, D-112): la stessa per i pulsanti e per il server.
import { describe, expect, it } from 'vitest';
import type { ServerState } from '../../shared/api-types';
import {
  MAX_MODS_PER_ACTION,
  MODHUB_ID_PATTERN,
  MOD_FILE_PATTERN,
  commandRefusal,
  isCommandAllowed,
  isModActionAllowed,
  modActionRefusal,
  modHubInputMessage,
  parseModHubInput,
  type ModHubInputProblem,
  type ServerCommand,
} from '../../shared/commands';

const STATES: ServerState[] = ['FERMA', 'IN_ATTESA', 'IN_GIOCO', 'IN_AVVIO', 'IRRAGGIUNGIBILE'];
const COMMANDS: ServerCommand[] = ['start', 'stop', 'restart'];

describe('isCommandAllowed', () => {
  // Righe di R-44: partita ferma → solo Avvia; in attesa o in gioco → Ferma e Riavvia; il resto nessuno
  const expected: Record<ServerState, ServerCommand[]> = {
    FERMA: ['start'],
    IN_ATTESA: ['stop', 'restart'],
    IN_GIOCO: ['stop', 'restart'],
    IN_AVVIO: [],
    IRRAGGIUNGIBILE: [],
  };

  it.each(STATES)('segue la tabella di R-44 in %s', (state) => {
    expect(COMMANDS.filter((command) => isCommandAllowed(state, command))).toEqual(expected[state]);
  });
});

describe('commandRefusal', () => {
  it('dà un testo in italiano per ogni comando non ammesso', () => {
    for (const state of STATES) {
      for (const command of COMMANDS) {
        if (isCommandAllowed(state, command)) continue;
        expect(commandRefusal(state, command)).not.toBe('');
      }
    }
  });

  it('dice la ragione giusta', () => {
    expect(commandRefusal('FERMA', 'stop')).toBe('La partita è già ferma.');
    expect(commandRefusal('IN_GIOCO', 'start')).toBe('La partita è già avviata.');
    expect(commandRefusal('IN_AVVIO', 'restart')).toContain('si sta avviando');
    expect(commandRefusal('IRRAGGIUNGIBILE', 'stop')).toContain('non risponde');
  });
});

describe('azioni sulle mod (R-45, D-109)', () => {
  it('si fanno solo a partita ferma', () => {
    expect(STATES.filter((state) => isModActionAllowed(state))).toEqual(['FERMA']);
  });

  it('ogni stato non ammesso ha un motivo in italiano, e FERMA nessuno', () => {
    expect(modActionRefusal('FERMA')).toBe('');
    for (const state of STATES.filter((candidate) => !isModActionAllowed(candidate))) {
      expect(modActionRefusal(state)).not.toBe('');
    }
    expect(modActionRefusal('IN_GIOCO')).toContain('ferma prima la partita');
    expect(modActionRefusal('IN_ATTESA')).toContain('ferma prima la partita');
    expect(modActionRefusal('IN_AVVIO')).toContain('si sta avviando');
    expect(modActionRefusal('IRRAGGIUNGIBILE')).toContain('non risponde');
  });

  it('Attiva e Disattiva ammettono al massimo 5 mod per volta', () => {
    expect(MAX_MODS_PER_ACTION).toBe(5);
  });

  it.each(['FS25_Crai2.zip', 'a.zip', 'FS25_Mod-1.2.zip', '_x.zip'])(
    '«%s» è un nome di mod valido',
    (name) => {
      expect(MOD_FILE_PATTERN.test(name)).toBe(true);
    },
  );

  it.each([
    '',
    '.zip',
    'FS25_Crai2',
    'FS25_Crai2.dlc',
    'FS25_Crai2.zip.exe',
    'FS25 Crai2.zip',
    '../FS25_Crai2.zip',
    'mods/FS25_Crai2.zip',
    'a\\b.zip',
    'FS25_Crai2.zip\n',
    `${'a'.repeat(120)}.zip`,
    '.hidden.zip',
    'FS25_è.zip',
  ])('«%s» non è un nome di mod valido', (name) => {
    expect(MOD_FILE_PATTERN.test(name)).toBe(false);
  });
});

describe('MODHUB_ID_PATTERN (R-45, D-120)', () => {
  it.each(['1', '366198', '123456789'])('ammette %s', (id) => {
    expect(MODHUB_ID_PATTERN.test(id)).toBe(true);
  });

  it.each([
    '',
    '0',
    '0123',
    '1234567890',
    '-5',
    '1.5',
    ' 12',
    '12 ',
    'abc',
    '12a',
    '１２３',
    '1\n',
  ])('rifiuta «%s»', (id) => {
    expect(MODHUB_ID_PATTERN.test(id)).toBe(false);
  });
});

describe('parseModHubInput: numero o link di farming-simulator.com (R-45, D-120)', () => {
  const ok = (id: string) => ({ ok: true, id });
  const bad = (problem: ModHubInputProblem) => ({ ok: false, problem });

  it('accetta il numero, anche con spazi intorno', () => {
    expect(parseModHubInput('366198')).toEqual(ok('366198'));
    expect(parseModHubInput('  366198  ')).toEqual(ok('366198'));
    expect(parseModHubInput('\t42\n')).toEqual(ok('42'));
  });

  it.each([
    'https://www.farming-simulator.com/mod.php?mod_id=366198&title=fs2025',
    'https://www.farming-simulator.com/mod.php?lang=en&country=it&mod_id=366198&title=fs2025',
    'https://farming-simulator.com/mod.php?mod_id=366198&title=fs2025',
    'http://www.farming-simulator.com/mod.php?mod_id=366198&title=fs2025',
    'www.farming-simulator.com/mod.php?mod_id=366198&title=fs2025',
    'farming-simulator.com/mod.php?mod_id=366198&title=fs2025',
    'HTTPS://WWW.FARMING-SIMULATOR.COM/mod.php?mod_id=366198&title=FS2025',
    '  https://www.farming-simulator.com/mod.php?mod_id=366198&title=fs2025  ',
    // Senza `title` si ritiene l'edizione del sito (il numero è comunque quello che si installa)
    'https://www.farming-simulator.com/mod.php?mod_id=366198',
    'https://www.farming-simulator.com/mod.php?mod_id=366198&title=fs2025#comments',
  ])('ricava il numero da %s', (link) => {
    expect(parseModHubInput(link)).toEqual(ok('366198'));
  });

  it.each([
    'https://www.farming-simulator.com/mod.php?mod_id=366198&title=fs2022',
    'https://www.farming-simulator.com/mod.php?mod_id=366198&title=fs2019',
    'https://www.farming-simulator.com/mod.php?mod_id=366198&title=',
  ])('rifiuta un’altra edizione: %s', (link) => {
    expect(parseModHubInput(link)).toEqual(bad('OTHER_EDITION'));
  });

  it.each([
    'https://example.com/mod.php?mod_id=366198&title=fs2025',
    'https://www.farming-simulator.com.example.com/mod.php?mod_id=366198&title=fs2025',
    'https://example.com/www.farming-simulator.com/mod.php?mod_id=366198',
    'https://notfarming-simulator.com/mod.php?mod_id=366198',
    'https://mods.farming-simulator.com/mod.php?mod_id=366198',
  ])('rifiuta un altro sito: %s', (link) => {
    expect(parseModHubInput(link)).toEqual(bad('OTHER_SITE'));
  });

  it.each([
    'abc',
    '123abc',
    'mod_id=366198',
    '12 34',
    'https://www.farming-simulator.com/mod.php',
    'https://www.farming-simulator.com/mod.php?title=fs2025',
    'https://www.farming-simulator.com/mod.php?mod_id=&title=fs2025',
    'https://www.farming-simulator.com/mod.php?mod_id=abc&title=fs2025',
    'https://www.farming-simulator.com/mod.php?mod_id=0123&title=fs2025',
    'https://www.farming-simulator.com/mod.php?mod_id=1234567890&title=fs2025',
    'https://www.farming-simulator.com/mod.php?mod_id=-5&title=fs2025',
    'https://',
    'ftp://www.farming-simulator.com/mod.php?mod_id=366198',
    'javascript:alert(1)',
    '0',
    '-5',
    '1.5',
  ])('non trova il numero in «%s»', (text) => {
    expect(parseModHubInput(text)).toEqual(bad('INVALID'));
  });

  it('un campo vuoto è EMPTY', () => {
    expect(parseModHubInput('')).toEqual(bad('EMPTY'));
    expect(parseModHubInput('   \n ')).toEqual(bad('EMPTY'));
  });

  it('usa il primo mod_id se il link ne ha due, e solo se è valido', () => {
    expect(
      parseModHubInput('farming-simulator.com/mod.php?mod_id=7&mod_id=8&title=fs2025'),
    ).toEqual(ok('7'));
  });
});

describe('modHubInputMessage', () => {
  it.each(['EMPTY', 'INVALID', 'OTHER_SITE', 'OTHER_EDITION'] as ModHubInputProblem[])(
    'dà un testo in italiano per %s, senza segni di debug',
    (problem) => {
      const text = modHubInputMessage(problem);
      expect(text).not.toBe('');
      expect(text).toMatch(/[.]$/);
      expect(text).not.toMatch(/undefined|null|\{|\}/);
    },
  );

  it('i quattro testi sono diversi', () => {
    const problems: ModHubInputProblem[] = ['EMPTY', 'INVALID', 'OTHER_SITE', 'OTHER_EDITION'];
    expect(new Set(problems.map(modHubInputMessage)).size).toBe(4);
  });
});
