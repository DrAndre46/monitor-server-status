import { describe, expect, it } from 'vitest';
import type { ServerState, StatusResponse } from '../../../shared/api-types';
import { installedMod } from '../core/mod-manage-store.testing';
import { STALE_TEXT, filterManageRows, manageAvailability, manageRows } from './mod-manage-view';
import { searchRows } from './mod-view';

function status(state: ServerState, commandsEnabled = true): StatusResponse {
  return {
    state,
    checkedAt: new Date(2026, 11, 11, 17, 0).toISOString(),
    server: null,
    players: [],
    activeModCount: 0,
    ping: null,
    startup: null,
    runningSince: null,
    notes: [],
    commandsEnabled,
  };
}

describe('manageAvailability (scelta 4A)', () => {
  it('a partita ferma, in produzione e con dato fresco c’è il pulsante', () => {
    expect(manageAvailability(status('FERMA'), false)).toEqual({ kind: 'ready' });
  });

  it('senza stato o fuori dalla produzione non c’è nulla da mostrare', () => {
    expect(manageAvailability(null, false)).toEqual({ kind: 'hidden' });
    expect(manageAvailability(status('FERMA', false), false)).toEqual({ kind: 'hidden' });
    // Anche con la partita in corso: fuori dalla produzione nessun comando, quindi nessuna spiegazione
    expect(manageAvailability(status('IN_GIOCO', false), true)).toEqual({ kind: 'hidden' });
  });

  it('con il dato vecchio dice che non si modifica nulla su dati non aggiornati', () => {
    expect(manageAvailability(status('FERMA'), true)).toEqual({
      kind: 'blocked',
      text: STALE_TEXT,
    });
  });

  it('con la partita non ferma scrive il motivo, lo stesso del server (R-45)', () => {
    const reason = (state: ServerState) => {
      const availability = manageAvailability(status(state), false);
      return availability.kind === 'blocked' ? availability.text : null;
    };

    expect(reason('IN_ATTESA')).toBe('Le mod si cambiano a partita ferma: ferma prima la partita.');
    expect(reason('IN_GIOCO')).toBe('Le mod si cambiano a partita ferma: ferma prima la partita.');
    expect(reason('IN_AVVIO')).toBe(
      'La partita si sta avviando: le mod si cambiano a partita ferma.',
    );
    expect(reason('IRRAGGIUNGIBILE')).toBe('Il server non risponde: nessuna modifica alle mod.');
  });
});

describe('manageRows', () => {
  const HOUSE = installedMod('FS25_House.zip', { title: 'Casa Rossa' });
  const SILO = installedMod('FS25_Silo.zip', { neededBy: ['FS25_Station.zip', 'FS25_Farm.zip'] });
  const LOOSE = installedMod('FS25_Loose.zip', { neededBy: [] });
  const OFF = installedMod('FS25_Off.zip', { active: false, neededBy: ['FS25_Silo.zip'] });

  it('il nome tecnico è il file senza .zip e il salvataggio si confronta con quello', () => {
    const rows = manageRows([HOUSE, SILO], new Set(['FS25_House']));

    expect(rows.map((row) => row.name)).toEqual(['FS25_House', 'FS25_Silo']);
    expect(rows.map((row) => row.inSavegame)).toEqual([true, false]);
  });

  it('con il salvataggio non letto nessuna mod risulta «nel salvataggio»', () => {
    expect(manageRows([HOUSE], null)[0]?.inSavegame).toBe(false);
  });

  it('una mod attiva richiesta da altre è bloccata e dice a chi serve', () => {
    const [house, silo, loose] = manageRows([HOUSE, SILO, LOOSE], null);

    expect(house).toMatchObject({ needed: false, locked: false, neededText: null });
    expect(silo).toMatchObject({
      needed: true,
      locked: true,
      neededText: 'Serve a: FS25_Station.zip, FS25_Farm.zip',
    });
    // GIANTS non dice quali: si dice comunque che serve ad altre
    expect(loose).toMatchObject({ locked: true, neededText: 'Serve ad altre mod attive' });
  });

  it('una mod non attiva e richiesta non è bloccata per la scelta: si può ancora attivare', () => {
    expect(manageRows([OFF], null)[0]).toMatchObject({ needed: true, locked: false });
  });

  it('si cerca per titolo e per nome del file, senza badare a maiuscole e accenti', () => {
    const rows = manageRows([HOUSE, SILO], null);

    expect(searchRows(rows, 'casa').map((row) => row.name)).toEqual(['FS25_House']);
    expect(searchRows(rows, 'fs25_silo').map((row) => row.name)).toEqual(['FS25_Silo']);
  });
});

describe('filterManageRows', () => {
  const ON = installedMod('FS25_On.zip');
  const OFF = installedMod('FS25_Off.zip', { active: false });
  const rows = manageRows([ON, OFF], null);

  it('tutte, attive o non attive', () => {
    expect(filterManageRows(rows, 'tutte')).toHaveLength(2);
    expect(filterManageRows(rows, 'attive').map((row) => row.name)).toEqual(['FS25_On']);
    expect(filterManageRows(rows, 'non-attive').map((row) => row.name)).toEqual(['FS25_Off']);
  });
});
