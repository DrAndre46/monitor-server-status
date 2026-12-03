import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { LogAnalysis } from '../../../shared/api-types';
import { Icon } from '../shared/icon';
import { Panel } from '../shared/panel';
import { SearchField } from '../shared/search-field';
import { SAVEGAME_NOT_READ_CONFLICTS, conflictRows, plural, searchRows } from './mod-view';

/**
 * Possibili conflitti (R-33, D-09, 02-design.md §9.2): gli indizi dell'analisi, dal più al meno affidabile, ognuno
 * con tipo, grado di affidabilità, spiegazione e link al Log per le mod che hanno messaggi. Sono indizi, mai
 * certezze (P-09). La ricerca per nome tiene gli indizi che riguardano quella mod (D-99). Se il salvataggio non
 * si è letto lo dice, perché «nessun indizio» non vorrebbe più dire «nessun problema».
 */
@Component({
  selector: 'app-mod-conflicts',
  imports: [Icon, Panel, RouterLink, SearchField],
  templateUrl: './mod-conflicts.html',
  styleUrls: ['./mod-list.css', './mod-conflicts.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModConflicts {
  readonly analysis = input.required<LogAnalysis>();

  protected readonly savegameNote = SAVEGAME_NOT_READ_CONFLICTS;
  protected readonly query = signal('');
  protected readonly rows = computed(() => conflictRows(this.analysis()));
  protected readonly visible = computed(() => searchRows(this.rows(), this.query()));

  // «26 indizi», oppure «2 di 26 indizi» durante una ricerca
  protected readonly summary = computed(() => {
    const total = this.rows().length;
    const shown = this.visible().length;
    const all = plural(total, 'indizio', 'indizi');
    return shown === total ? all : `${shown} di ${all}`;
  });

  // Senza salvataggio «nessun indizio» non vale per tutti i tipi: non si dice che non ci sono conflitti (P-09)
  protected readonly emptyText = computed(() =>
    this.analysis().savegameRead
      ? 'Nessun indizio di conflitto nell’ultimo log.'
      : 'Nessun indizio trovato con quello che si è potuto leggere.',
  );
}
