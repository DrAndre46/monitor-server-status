import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { ModHubStore } from '../core/modhub-store';
import { ModManageStore } from '../core/mod-manage-store';
import { Icon } from '../shared/icon';
import { SearchField } from '../shared/search-field';
import { ModHubDialog } from './modhub-dialog';
import { categoryLabel, hubRange, hubRows, type HubRow } from './modhub-view';
import type { ManageAvailability } from './mod-manage-view';
import { searchRows } from './mod-view';

/**
 * Vista «ModHub» di «Gestisci» (R-45, D-120, D-121; 02-design.md §6.5, scelta 1B-3): solo il catalogo di GIANTS, con
 * la categoria e «Da link» sulla stessa riga, le pagine da 250 mod, il filtro sulla pagina aperta (il catalogo non ha
 * una ricerca) e il pulsante di installazione su ogni riga. Qui non si invia nulla: le richieste partono dal dialogo
 * (ModHubDialog); il catalogo si legge solo aprendo la vista e cambiando categoria o pagina.
 */
@Component({
  selector: 'app-mod-hub',
  imports: [Icon, ModHubDialog, SearchField],
  templateUrl: './modhub.html',
  styleUrls: ['./mod-manage.css', './modhub.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModHub {
  private readonly hub = inject(ModHubStore);
  private readonly manage = inject(ModManageStore);

  /** Se le mod si possono installare ora (partita ferma, dato fresco): altrimenti «Installa» è spento con il motivo. */
  readonly availability = input.required<ManageAvailability>();

  protected readonly loading = this.hub.loading;
  protected readonly error = this.hub.error;
  protected readonly catalog = this.hub.catalog;
  protected readonly category = this.hub.category;
  protected readonly hasPrevious = this.hub.hasPrevious;
  protected readonly hasNext = this.hub.hasNext;
  protected readonly cooldownSec = this.manage.cooldownSec;

  protected readonly query = signal('');

  protected readonly categories = computed(() =>
    (this.catalog()?.categories ?? []).map((item) => ({
      id: item.id,
      label: categoryLabel(item.id, item.label),
    })),
  );

  private readonly rows = computed<readonly HubRow[] | null>(() => {
    const catalog = this.catalog();
    return catalog === null ? null : hubRows(catalog.entries, this.hub.installedFiles());
  });

  protected readonly visibleRows = computed(() => searchRows(this.rows() ?? [], this.query()));

  /** «1–250 di 5058». */
  protected readonly range = computed(() => {
    const catalog = this.catalog();
    return catalog === null ? '' : hubRange(catalog);
  });

  /** Quante mod ha la pagina, per dire che il filtro vale solo per quelle. */
  protected readonly pageSize = computed(() => this.rows()?.length ?? 0);

  /** «250 mod in questa pagina», oppure «12 di 250 mod in questa pagina» con il filtro. */
  protected readonly summary = computed(() => {
    const total = this.pageSize();
    const shown = this.visibleRows().length;
    return shown === total
      ? `${total} mod in questa pagina`
      : `${shown} di ${total} mod in questa pagina`;
  });

  /** Testo al posto dell'elenco; null quando ci sono righe da mostrare. */
  protected readonly message = computed<string | null>(() => {
    if (this.rows() === null) return null;
    if (this.pageSize() === 0) return 'Questa categoria non ha mod';
    return this.visibleRows().length === 0 ? 'Nessuna mod trovata in questa pagina' : null;
  });

  /** Il motivo per cui «Installa» è spento, se ce n'è uno; l'attesa dei 60 s ha il suo testo. */
  protected readonly blockedText = computed(() => {
    const availability = this.availability();
    return availability.kind === 'blocked' ? availability.text : null;
  });

  protected readonly actionsEnabled = computed(
    () => this.availability().kind === 'ready' && this.cooldownSec() === 0,
  );

  constructor() {
    // Si entra nella vista: la prima pagina («All») si legge solo se non c'è già
    this.hub.openCatalog();
  }

  protected chooseCategory(event: Event): void {
    const value = event.target instanceof HTMLSelectElement ? Number(event.target.value) : NaN;
    if (Number.isInteger(value) && value > 0) this.hub.chooseCategory(value);
    // Il menu mostra la categoria che si vede finché quella nuova non arriva
    if (event.target instanceof HTMLSelectElement) event.target.value = String(this.category());
  }

  protected previousPage(): void {
    this.hub.previousPage();
  }

  protected nextPage(): void {
    this.hub.nextPage();
  }

  protected reload(): void {
    this.hub.reloadCatalog();
  }

  protected askLink(): void {
    if (this.actionsEnabled()) this.hub.askLink();
  }

  protected askEntry(row: HubRow): void {
    if (this.actionsEnabled() && !row.installed) this.hub.askEntry(row.entry);
  }
}
