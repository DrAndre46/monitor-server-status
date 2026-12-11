// Dalle impostazioni lette nella pagina GIANTS a quelle da mostrare nel dialogo di Avvia (T-50; R-44, D-115).
// Solo logica pura, senza I/O. Il testo viene dalla pagina: si accorcia e si ripulisce, e i soldi del
// salvataggio, che stanno nel testo dello slot, non passano.
import type { StartSettings } from '../../shared/api-types';
import type { StartSummary } from './parse-home-page';

const MAX_TEXT = 60;

function clean(text: string): string {
  // Senza caratteri di controllo né spazi doppi, e di lunghezza limitata
  return text
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TEXT);
}

// «SAVEGAME 1 - Map: Illschwang, Money: 1450623 $» → «Illschwang»
function mapOfSavegame(label: string): string | null {
  const match = /-\s*Map:\s*([^,]+)/.exec(label);
  const name = clean(match?.[1] ?? '');
  return name === '' ? null : name;
}

export function toStartSettings(summary: StartSummary): StartSettings {
  const mapName = summary.isNewGame
    ? clean(summary.mapLabel) || null
    : mapOfSavegame(summary.savegameLabel);
  let pauseIfEmpty: boolean | null = null;
  if (summary.pauseValue === '2') pauseIfEmpty = true;
  else if (summary.pauseValue === '1') pauseIfEmpty = false;
  return {
    slot: summary.slot,
    mapName,
    isNewGame: summary.isNewGame,
    language: clean(summary.languageLabel),
    autoSaveMinutes: summary.autoSaveMinutes,
    pauseIfEmpty,
    crossplay: summary.crossplay,
  };
}
