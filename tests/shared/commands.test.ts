// Tabella dei comandi per stato (R-44, D-112): la stessa per i pulsanti e per il server.
import { describe, expect, it } from 'vitest';
import type { ServerState } from '../../shared/api-types';
import { commandRefusal, isCommandAllowed, type ServerCommand } from '../../shared/commands';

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
