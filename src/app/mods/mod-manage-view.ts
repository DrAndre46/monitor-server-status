import type { InstalledMod, StatusResponse } from '../../../shared/api-types';
import { isModActionAllowed, modActionRefusal } from '../../../shared/commands';
import { technicalName } from '../core/mod-manage-store';
import { normalizeSearch } from '../shared/format';

/**
 * Logica pura della gestione delle mod (T-51, R-45): cosa mostrare dell'entrata «Gestisci» e come preparare le
 * righe dell'elenco letto da GIANTS. Sta fuori dai componenti, come `mod-view.ts`, così si prova senza disegnare.
 */

/**
 * Cosa dice il sito dell'entrata «Gestisci» (scelta 4A): `hidden` = niente, perché il sito non è quello di
 * produzione o non ha ancora uno stato; `ready` = il pulsante; `blocked` = nessun pulsante e il motivo scritto.
 */
export type ManageAvailability =
  | { readonly kind: 'hidden' }
  | { readonly kind: 'ready' }
  | { readonly kind: 'blocked'; readonly text: string };

/** Il dato vecchio non basta: «a partita ferma» va letto da uno stato fresco (R-05, P-09). */
export const STALE_TEXT = 'Nessuna modifica alle mod su dati non aggiornati.';

export function manageAvailability(
  status: StatusResponse | null,
  stale: boolean,
): ManageAvailability {
  // Fuori dalla produzione i comandi sono spenti: l'elenco non si può cambiare, e non c'è nulla da spiegare (D-110)
  if (status === null || !status.commandsEnabled) return { kind: 'hidden' };
  if (stale) return { kind: 'blocked', text: STALE_TEXT };
  if (!isModActionAllowed(status.state)) {
    return { kind: 'blocked', text: modActionRefusal(status.state) };
  }
  return { kind: 'ready' };
}

/** Quali mod mostrare nella gestione: tutte, le attive o le non attive. */
export type ManageFilter = 'tutte' | 'attive' | 'non-attive';

/** Una riga dell'elenco di gestione, con ciò che serve a disegnarla e a cercarla. */
export interface ManageRow {
  readonly mod: InstalledMod;
  /** Nome tecnico (senza `.zip`), come lo scrive il salvataggio. */
  readonly name: string;
  /** Il salvataggio la richiede; falso anche se il salvataggio non si è letto (si dice a parte). */
  readonly inSavegame: boolean;
  /** GIANTS non la lascia disattivare né eliminare: altre mod attive la richiedono. */
  readonly needed: boolean;
  /** Attiva e richiesta da altre: non si può né disattivare né eliminare, quindi la casella è spenta. */
  readonly locked: boolean;
  /** «Serve a: A.zip, B.zip»; null se la mod non è richiesta da nessuna. */
  readonly neededText: string | null;
  /** Titolo e nome tecnico già normalizzati: la ricerca non li ricalcola a ogni tasto. */
  readonly searchText: string;
}

/** Il testo del blocco; se GIANTS non dice quali mod la richiedono, si dice comunque che serve ad altre. */
function neededText(neededBy: readonly string[] | null): string | null {
  if (neededBy === null) return null;
  return neededBy.length === 0 ? 'Serve ad altre mod attive' : `Serve a: ${neededBy.join(', ')}`;
}

export function manageRows(
  mods: readonly InstalledMod[],
  savegame: ReadonlySet<string> | null,
): readonly ManageRow[] {
  return mods.map((mod) => {
    const name = technicalName(mod.file);
    const needed = mod.neededBy !== null;
    return {
      mod,
      name,
      inSavegame: savegame?.has(name) ?? false,
      needed,
      locked: mod.active && needed,
      neededText: neededText(mod.neededBy),
      // Un titolo vuoto non è un titolo: si cerca per nome tecnico
      searchText: normalizeSearch(`${mod.title}\n${mod.file}`),
    };
  });
}

/** Il filtro per stato, prima della ricerca. */
export function filterManageRows(
  rows: readonly ManageRow[],
  filter: ManageFilter,
): readonly ManageRow[] {
  if (filter === 'tutte') return rows;
  return rows.filter((row) => row.mod.active === (filter === 'attive'));
}
