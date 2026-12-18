// Tabella dei comandi per stato (R-44, D-112): la stessa per i pulsanti e per il server.
import { describe, expect, it } from 'vitest';
import type { ServerState } from '../../shared/api-types';
import {
  MAX_MODS_PER_ACTION,
  MOD_FILE_PATTERN,
  commandRefusal,
  isCommandAllowed,
  isModActionAllowed,
  modActionRefusal,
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
