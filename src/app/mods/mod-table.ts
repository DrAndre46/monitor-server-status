import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import type { LogAnalysis, ModReport, ModsResponse } from '../../../shared/api-types';
import { FilterChips, type ChipOption } from '../shared/filter-chips';
import { normalizeSearch } from '../shared/format';
import { Icon } from '../shared/icon';
import { Panel } from '../shared/panel';
import { SearchField } from '../shared/search-field';
import type { ManageAvailability } from './mod-manage-view';
import { searchRows } from './mod-view';

/** Stati del filtro (R-30): le attive vengono dal feed, le altre due dall'analisi del log (R-32). */
export type ModStatusFilter = 'attive' | 'non-caricate' | 'scartate';

/** Testo dei filtri non caricate e scartate finché non c'è un'analisi: rimanda ad «Analizza log» (D-77, T-23). */
export const NO_ANALYSIS = 'Nessuna analisi: usa «Analizza log» nella Home';

/** Riga della tabella, uguale per mod attive e non attive; `null` si mostra «—» (D-77). */
interface ModRow {
  readonly name: string;
  readonly title: string | null;
  readonly author: string | null;
  readonly version: string | null;
  readonly isDlc: boolean;
  /** Titolo e nome già normalizzati: la ricerca non li ricalcola a ogni tasto. */
  readonly searchText: string;
}

const FILTERS: readonly { readonly id: ModStatusFilter; readonly label: string }[] = [
  { id: 'attive', label: 'Attive' },
  { id: 'non-caricate', label: 'Non caricate' },
  { id: 'scartate', label: 'Scartate' },
];

// Elenco vuoto: c'è il dato, ma nessuna mod in quello stato
const NONE: Readonly<Record<ModStatusFilter, string>> = {
  attive: 'Nessuna mod nel feed',
  'non-caricate': 'Nessuna mod non caricata',
  scartate: 'Nessuna mod scartata',
};

// Ora locale del browser, 24 ore, come la topbar (D-71)
const TIME = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });

function row(
  name: string,
  title: string | null,
  author: string | null,
  version: string | null,
): ModRow {
  // Un titolo vuoto nel feed non è un titolo: «—», come un dato che manca (P-09)
  const shownTitle = title === null || title.trim() === '' ? null : title;
  const searchText = normalizeSearch(`${shownTitle ?? ''}\n${name}`);
  return { name, title: shownTitle, author, version, isDlc: name.startsWith('pdlc_'), searchText };
}

// ModReport non ha l'autore (§3.1): «—». La versione viene da `Available mod` (D-81) e manca solo se il log non la dà
function reportRows(analysis: LogAnalysis | null, status: ModReport['status']): ModRow[] | null {
  if (analysis === null) return null;
  return analysis.mods.reports
    .filter((report) => report.status === status)
    .map((report) => row(report.name, report.title, null, report.version));
}

/**
 * Tabella delle mod con ricerca per titolo o nome tecnico e filtro per stato (R-30, 02-design.md §9.2).
 * Le attive arrivano da `/api/mods`; non caricate e scartate dall'analisi del log (R-32, T-22).
 * Sotto i 600 px ogni riga diventa un blocco, senza scroll orizzontale (D-77, R-06).
 * Con il sito di produzione e la partita ferma ha anche «Gestisci», che apre la gestione delle mod (T-51, 1B).
 */
@Component({
  selector: 'app-mod-table',
  imports: [FilterChips, Icon, Panel, SearchField],
  templateUrl: './mod-table.html',
  styleUrl: './mod-table.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModTable {
  /** Risposta di `/api/mods`; null finché non è arrivata. */
  readonly mods = input.required<ModsResponse | null>();
  /** Ultima analisi del log; null finché non c'è (arriva con T-22 e T-23). */
  readonly analysis = input.required<LogAnalysis | null>();
  /** Errore della lettura di `/api/mods`, in italiano. */
  readonly error = input<string | null>(null);
  readonly loading = input(false);
  /** Emesso da «Riprova». */
  readonly retry = output();
  /** «Gestisci» (T-51, scelta 4A): il pulsante, il motivo per cui non c'è, o niente. */
  readonly manage = input<ManageAvailability>({ kind: 'hidden' });
  /** Emesso da «Gestisci». */
  readonly manageStart = output();

  /** Il motivo per cui «Gestisci» non c'è, scritto nel pannello; null se c'è il pulsante o non c'è nulla da dire. */
  protected readonly manageNote = computed(() => {
    const manage = this.manage();
    return manage.kind === 'blocked' ? manage.text : null;
  });

  protected readonly filter = signal<ModStatusFilter>('attive');
  protected readonly query = signal('');

  private readonly active = computed<ModRow[] | null>(
    () =>
      this.mods()?.active.map((mod) => row(mod.name, mod.title, mod.author, mod.version)) ?? null,
  );
  private readonly notLoaded = computed(() => reportRows(this.analysis(), 'non-caricata'));
  private readonly discarded = computed(() => reportRows(this.analysis(), 'scartata'));

  // Righe dello stato scelto, prima della ricerca; null = il dato non c'è ancora
  private readonly rows = computed<ModRow[] | null>(() => this.rowsOf(this.filter()));

  protected readonly visibleRows = computed(() => searchRows(this.rows() ?? [], this.query()));

  /** Testo al posto della tabella; null quando ci sono righe da mostrare. */
  protected readonly message = computed<string | null>(() => {
    const rows = this.rows();
    if (rows === null) return this.filter() === 'attive' ? '—' : NO_ANALYSIS;
    if (rows.length === 0) return NONE[this.filter()];
    return this.visibleRows().length === 0 ? 'Nessuna mod trovata' : null;
  });

  // «989 mod», oppure «12 di 989 mod» durante una ricerca
  protected readonly summary = computed(() => {
    const total = this.rows()?.length ?? 0;
    const shown = this.visibleRows().length;
    return shown === total ? `${total} mod` : `${shown} di ${total} mod`;
  });

  protected readonly readAt = computed(() => {
    const mods = this.mods();
    return mods === null ? null : `Letto alle ${TIME.format(new Date(mods.checkedAt))}`;
  });

  protected readonly tableLabel = computed(
    () => `Mod ${FILTERS.find((f) => f.id === this.filter())?.label.toLowerCase() ?? ''}`,
  );

  /**
   * Numero di mod per stato che corrispondono alla ricerca (D-99). Le attive sono null finché il feed non
   * risponde (si mostra «—»); non caricate e scartate prima di un'analisi mostrano 0, con la riga che dice
   * che si contano con l'analisi (D-95).
   */
  protected readonly filterOptions = computed<readonly ChipOption<ModStatusFilter>[]>(() => {
    const query = this.query();
    const active = this.active();
    const counts: Readonly<Record<ModStatusFilter, number | null>> = {
      attive: active === null ? null : searchRows(active, query).length,
      'non-caricate': searchRows(this.notLoaded() ?? [], query).length,
      scartate: searchRows(this.discarded() ?? [], query).length,
    };
    return FILTERS.map(({ id, label }) => ({ id, label, count: counts[id] }));
  });

  private rowsOf(filter: ModStatusFilter): ModRow[] | null {
    if (filter === 'attive') return this.active();
    return filter === 'non-caricate' ? this.notLoaded() : this.discarded();
  }
}
