import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { MAX_MODS_PER_ACTION } from '../../../shared/commands';
import { ModManageStore, type ManageAction } from '../core/mod-manage-store';
import { FilterChips, type ChipOption } from '../shared/filter-chips';
import { formatTime } from '../shared/format';
import { Icon } from '../shared/icon';
import { Panel } from '../shared/panel';
import { SearchField } from '../shared/search-field';
import {
  filterManageRows,
  manageRows,
  type ManageAvailability,
  type ManageFilter,
  type ManageRow,
} from './mod-manage-view';
import { ModManageDialog } from './mod-manage-dialog';
import { ModUploadDialog } from './mod-upload-dialog';
import { searchRows } from './mod-view';

const FILTERS: readonly { readonly id: ManageFilter; readonly label: string }[] = [
  { id: 'tutte', label: 'Tutte' },
  { id: 'attive', label: 'Attive' },
  { id: 'non-attive', label: 'Non attive' },
];

/** Testo dell'elenco vuoto: c'è il dato, ma nessuna mod in quello stato. */
const NONE: Readonly<Record<ManageFilter, string>> = {
  tutte: 'GIANTS non elenca nessuna mod',
  attive: 'Nessuna mod attiva',
  'non-attive': 'Nessuna mod non attiva',
};

const SAVEGAME_UNKNOWN =
  'Il salvataggio non si è letto: non so quali mod usa la partita. Il dialogo di conferma non può avvisarti.';

/**
 * «Gestisci» dell'elenco delle mod (R-45, D-109, D-119; 02-design.md §6.5, scelte 1B 2A): la stessa lista, ma
 * letta da GIANTS, con le caselle per attivare e disattivare fino a 5 mod per volta e il cestino per eliminarne
 * una. Le mod richieste da altre mod attive hanno il lucchetto e nessuna azione: GIANTS non le lascia toccare.
 * Le azioni partono dal dialogo di conferma (ModManageDialog); qui non si invia nulla. «Carica zip» (R-46, D-129)
 * sta accanto a «Fine»: sceglie un solo file e apre il suo dialogo (ModUploadDialog), con le stesse condizioni.
 */
@Component({
  selector: 'app-mod-manage',
  imports: [FilterChips, Icon, ModManageDialog, ModUploadDialog, Panel, SearchField],
  templateUrl: './mod-manage.html',
  styleUrl: './mod-manage.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModManage {
  private readonly store = inject(ModManageStore);

  /** Se le mod si possono cambiare ora (partita ferma, dato fresco): altrimenti le azioni sono spente con il motivo. */
  readonly availability = input.required<ManageAvailability>();

  protected readonly loading = this.store.loading;
  protected readonly error = this.store.error;
  protected readonly cooldownSec = this.store.cooldownSec;
  protected readonly maxMods = MAX_MODS_PER_ACTION;

  protected readonly filter = signal<ManageFilter>('tutte');
  protected readonly query = signal('');

  private readonly rows = computed<readonly ManageRow[] | null>(() => {
    const list = this.store.list();
    return list === null ? null : manageRows(list.mods, list.savegame);
  });

  /** Vero quando l'elenco di GIANTS è arrivato almeno una volta: prima ci sono solo l'attesa o l'errore. */
  protected readonly loaded = computed(() => this.rows() !== null);

  private readonly selectedSet = computed(() => new Set(this.store.selected()));

  // Righe dello stato scelto e della ricerca
  protected readonly visibleRows = computed(() =>
    searchRows(filterManageRows(this.rows() ?? [], this.filter()), this.query()),
  );

  /** «1026 mod», oppure «12 di 1026 mod» con la ricerca o un filtro. */
  protected readonly summary = computed(() => {
    const total = this.rows()?.length ?? 0;
    const shown = this.visibleRows().length;
    return shown === total ? `${total} mod` : `${shown} di ${total} mod`;
  });

  /** Testo al posto dell'elenco; null quando ci sono righe da mostrare. */
  protected readonly message = computed<string | null>(() => {
    const rows = this.rows();
    if (rows === null) return null;
    if (filterManageRows(rows, this.filter()).length === 0) return NONE[this.filter()];
    return this.visibleRows().length === 0 ? 'Nessuna mod trovata' : null;
  });

  protected readonly readAt = computed(() => {
    const list = this.store.list();
    const time = list === null ? null : formatTime(list.checkedAt);
    return time === null ? null : `Da GIANTS alle ${time}`;
  });

  /** Numero di mod per stato che corrispondono alla ricerca, come nella tabella (D-99). */
  protected readonly filterOptions = computed<readonly ChipOption<ManageFilter>[]>(() => {
    const rows = this.rows();
    const query = this.query();
    return FILTERS.map(({ id, label }) => ({
      id,
      label,
      count: rows === null ? null : searchRows(filterManageRows(rows, id), query).length,
    }));
  });

  protected readonly savegameUnknown = computed(() => {
    const list = this.store.list();
    return list !== null && list.savegame === null ? SAVEGAME_UNKNOWN : null;
  });

  protected readonly selectedCount = computed(() => this.store.selected().length);
  protected readonly toActivate = computed(() => this.store.toActivate().length);
  protected readonly toDeactivate = computed(() => this.store.toDeactivate().length);

  /** Il motivo per cui le azioni sono spente, se ce n'è uno; l'attesa dei 60 s ha il suo testo nei pulsanti. */
  protected readonly blockedText = computed(() => {
    const availability = this.availability();
    return availability.kind === 'blocked' ? availability.text : null;
  });

  /** Le azioni partono solo a partita ferma, con dato fresco, senza attesa, senza un'altra lettura in corso. */
  protected readonly actionsEnabled = computed(
    () => this.availability().kind === 'ready' && this.cooldownSec() === 0 && !this.loading(),
  );

  /** Il testo sul pulsante: con l'attesa in corso mostra i secondi che mancano (non cambia larghezza, D-112). */
  protected actionLabel(action: ManageAction): string {
    const name = action === 'activate' ? 'Attiva' : 'Disattiva';
    const count = action === 'activate' ? this.toActivate() : this.toDeactivate();
    const seconds = this.cooldownSec();
    return seconds > 0 ? `${name} (${count}) · ${seconds} s` : `${name} (${count})`;
  }

  /** «Carica zip», con l'attesa dei 60 s scritta nel pulsante come per Attiva e Disattiva (la larghezza non cambia). */
  protected readonly uploadLabel = computed(() => {
    const seconds = this.cooldownSec();
    return seconds > 0 ? `Carica zip · ${seconds} s` : 'Carica zip';
  });

  protected isSelected(row: ManageRow): boolean {
    return this.selectedSet().has(row.mod.file);
  }

  /** La casella si spegne se la mod è bloccata, o se ce ne sono già 5 e questa non è tra le scelte. */
  protected isCheckDisabled(row: ManageRow): boolean {
    return row.locked || (!this.isSelected(row) && this.selectedCount() >= MAX_MODS_PER_ACTION);
  }

  protected toggle(row: ManageRow): void {
    this.store.toggle(row.mod.file);
  }

  protected clearSelection(): void {
    this.store.clearSelection();
  }

  protected ask(action: ManageAction, file?: string): void {
    if (this.actionsEnabled()) this.store.ask(action, file);
  }

  // Una mod richiesta da altre non si elimina: il cestino è spento e il clic non fa nulla
  protected askDelete(row: ManageRow): void {
    if (!row.needed) this.ask('delete', row.mod.file);
  }

  /** Il pulsante apre il selettore dei file, ma solo se il caricamento è possibile ora: spento = nessun selettore. */
  protected chooseZip(input: HTMLInputElement): void {
    if (this.actionsEnabled()) input.click();
  }

  /** Un solo file: lo store apre il dialogo con i controlli. Il selettore si azzera, così lo stesso file si può riscegliere. */
  protected onZipChosen(input: HTMLInputElement): void {
    const file = input.files?.item(0) ?? null;
    input.value = '';
    if (file !== null) this.store.pickUpload(file);
  }

  protected reload(): void {
    this.store.load();
  }

  protected finish(): void {
    this.store.close();
  }

  /** Nome del cestino per gli screen reader: dice anche perché è spento. */
  protected deleteName(row: ManageRow): string {
    return row.needed
      ? `Elimina ${row.mod.title}: non possibile, altre mod attive la richiedono`
      : `Elimina ${row.mod.title}`;
  }
}
