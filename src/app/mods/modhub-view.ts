import type { InstalledMod, ModHubCatalogResponse, ModHubEntry } from '../../../shared/api-types';
import { normalizeSearch } from '../shared/format';

/**
 * Logica pura della vista «ModHub» (T-52, R-45, D-121): le righe del catalogo, i testi del dialogo e il formato del
 * tempo. Sta fuori dai componenti, come `mod-manage-view.ts`, così si prova senza disegnare.
 */

/** Una riga del catalogo, con ciò che serve a disegnarla e a cercarla. */
export interface HubRow {
  readonly entry: ModHubEntry;
  /** La mod è già sul server: niente «Installa». */
  readonly installed: boolean;
  /** «Richiede: A, B» se la riga ha «Deps»; GIANTS non dice se le scarica da solo (D-120). */
  readonly requires: string | null;
  /** Titolo, file e autore già normalizzati: il filtro non li ricalcola a ogni tasto. */
  readonly searchText: string;
}

export function requiresText(deps: readonly string[]): string | null {
  return deps.length === 0 ? null : `Richiede: ${deps.join(', ')}`;
}

export function hubRows(
  entries: readonly ModHubEntry[],
  installedFiles: ReadonlySet<string>,
): readonly HubRow[] {
  return entries.map((entry) => ({
    entry,
    installed: installedFiles.has(entry.file),
    requires: requiresText(entry.deps),
    searchText: normalizeSearch(`${entry.title}\n${entry.file}\n${entry.author}`),
  }));
}

/** «1–250 di 5058»: le mod della pagina letta sul totale del catalogo. */
export function hubRange(catalog: Pick<ModHubCatalogResponse, 'from' | 'to' | 'total'>): string {
  return catalog.total === 0 ? '0 mod' : `${catalog.from}–${catalog.to} di ${catalog.total}`;
}

// Le categorie di GIANTS sono in inglese: quelle note si dicono in italiano, le altre restano com'è (campione 5/12)
const CATEGORY_LABELS: Readonly<Record<number, string>> = {
  1: 'Tutte',
  3: 'Aggiornate',
  5: 'Ultime arrivate',
  6: 'Migliori',
  7: 'Più scaricate',
  8: 'Pacchetti',
  9: 'Ufficiali',
  10: 'Mappe (Europa)',
  11: 'Mappe (Nord America)',
  12: 'Mappe (Sud America)',
  13: 'Mappe (altre)',
  14: 'Gameplay',
};

export function categoryLabel(id: number, fallback: string): string {
  return CATEGORY_LABELS[id] ?? fallback;
}

/** Il nome da dire all'utente: il titolo, o il file se GIANTS non dà un titolo. */
export function displayName(mod: Pick<InstalledMod, 'title' | 'file'>): string {
  return mod.title === '' ? mod.file : mod.title;
}

/** Il nome della mod che si sta installando: dal catalogo il titolo, da numero o link solo il numero. */
export function installingName(entry: ModHubEntry | null, id: string | null): string {
  if (entry !== null) return entry.title === '' ? entry.file : entry.title;
  return id === null ? 'la mod' : `la mod n. ${id}`;
}

/** «0:42»: i minuti e i secondi dal clic su «Installa». */
export function formatElapsed(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * L'esito riuscito: quali mod sono comparse nell'elenco riletto. Se sono non attive lo dice e suggerisce di attivarle;
 * se GIANTS le mostra già attive lo dice e basta, perché non è detto che arrivino sempre non attive (V-16).
 */
export function doneText(added: readonly InstalledMod[]): string {
  const [first] = added;
  if (first === undefined) return 'La mod è sul server.';
  if (added.length === 1) {
    return `${displayName(first)} (${first.size}) è sul server, ${first.active ? 'tra le mod attive' : 'tra le mod non attive'}.`;
  }
  const names = added.slice(0, 5).map(displayName).join(', ');
  const more = added.length > 5 ? ` e altre ${added.length - 5}` : '';
  return `Sono arrivate ${added.length} mod sul server: ${names}${more}.`;
}

/** Se vale la pena di dire come attivarle: solo quando almeno una delle nuove è non attiva. */
export function doneHint(added: readonly InstalledMod[]): string {
  return added.some((mod) => !mod.active)
    ? 'L’elenco è stato riletto da GIANTS. Attivala da «Sul server» quando vuoi: vale dal prossimo avvio della partita.'
    : 'L’elenco è stato riletto da GIANTS.';
}

/** Dopo 3 minuti senza la mod (non è un errore): cosa si sa e cosa no. */
export function waitedText(name: string, unchecked: boolean): string {
  return unchecked
    ? `Non sono riuscito a rileggere l’elenco da GIANTS per controllare se ${name} è arrivata.`
    : `Dopo 3 minuti ${name} non è tra le mod del server.`;
}

export const WAITED_HINT =
  'Il download può essere lento, il numero può non esistere o la mod può essere già installata: il sito non può distinguerli. Il server potrebbe finire più tardi: aggiorna l’elenco tra un po’.';
