// Dalle impostazioni lette nella pagina a quelle mostrate nel dialogo di Avvia (T-50; R-44, D-115).
import { describe, expect, it } from 'vitest';
import type { StartSummary } from '../../core/giants/parse-home-page';
import { toStartSettings } from '../../core/giants/start-settings';

const SUMMARY: StartSummary = {
  slot: 1,
  isNewGame: false,
  savegameLabel: 'SAVEGAME 1 - Map: Illschwang, Money: 1450000 $',
  mapLabel: 'Zielonka',
  languageLabel: 'Italiano',
  autoSaveMinutes: 20,
  pauseValue: '2',
  crossplay: false,
};

describe('toStartSettings', () => {
  it('con uno slot pieno prende la mappa dal testo dello slot e non fa passare i soldi', () => {
    const settings = toStartSettings(SUMMARY);
    expect(settings).toEqual({
      slot: 1,
      mapName: 'Illschwang',
      isNewGame: false,
      language: 'Italiano',
      autoSaveMinutes: 20,
      pauseIfEmpty: true,
      crossplay: false,
    });
    expect(JSON.stringify(settings)).not.toContain('1450000');
  });

  it('con uno slot vuoto prende la mappa scelta per la partita nuova', () => {
    const settings = toStartSettings({
      ...SUMMARY,
      slot: 3,
      isNewGame: true,
      savegameLabel: 'SAVEGAME 3 - Empty',
    });
    expect(settings.mapName).toBe('Zielonka');
    expect(settings.isNewGame).toBe(true);
  });

  it.each([
    ['1', false],
    ['2', true],
    ['3', null],
    ['', null],
  ])('pause_game_if_empty «%s» → %s', (pauseValue, expected) => {
    expect(toStartSettings({ ...SUMMARY, pauseValue }).pauseIfEmpty).toBe(expected);
  });

  it('senza mappa nel testo dello slot la mappa non è nota', () => {
    expect(toStartSettings({ ...SUMMARY, savegameLabel: 'SAVEGAME 1' }).mapName).toBeNull();
  });

  it('ripulisce e accorcia il testo che viene dalla pagina', () => {
    const settings = toStartSettings({
      ...SUMMARY,
      languageLabel: `  Ita\u0000liano\n${'x'.repeat(200)}`,
    });
    expect(settings.language.length).toBeLessThanOrEqual(60);
    expect(settings.language).not.toMatch(/\p{Cc}/u);
    expect(settings.language.startsWith('Ita liano')).toBe(true);
  });
});
