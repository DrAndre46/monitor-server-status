import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { IMPACTS } from '../shared/charts/impact';
import {
  hasActiveFilters,
  type ImpactFilter,
  type LogFilterState,
  type MessageCounts,
  type ModOption,
} from './log-view';

interface ImpactOption {
  readonly id: ImpactFilter;
  readonly label: string;
}

// «Tutti», i tre impatti (stessi nomi dei grafici) e i messaggi senza regola (D-83)
const IMPACT_OPTIONS: readonly ImpactOption[] = [
  { id: 'tutti', label: 'Tutti' },
  ...IMPACTS.map(({ impact, label }): ImpactOption => ({ id: impact, label })),
  { id: 'non-classificati', label: 'Non classificati' },
];

// Il valore di una <select> è sempre un testo: «» vuol dire «nessun filtro»
function selectedValue(event: Event): string | null {
  const value = event.target instanceof HTMLSelectElement ? event.target.value : '';
  return value === '' ? null : value;
}

/**
 * Filtri della pagina Log (R-43, 02-design.md §9.2): ricerca testuale, mod, impatto e livello.
 * Non tiene lo stato: lo riceve dalla pagina e le comunica ogni cambiamento (D-83). Menu e pulsanti sono
 * elementi nativi (D-29), quindi tastiera e screen reader funzionano senza codice in più.
 */
@Component({
  selector: 'app-log-filters',
  templateUrl: './log-filters.html',
  styleUrl: './log-filters.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LogFilters {
  readonly filters = input.required<LogFilterState>();
  /** Le mod del menu, con i loro messaggi nell'intera analisi. */
  readonly mods = input.required<readonly ModOption[]>();
  readonly levels = input.required<readonly string[]>();
  /** Messaggi per impatto secondo ricerca, mod e livello (D-99): i numeri dei pulsanti. */
  readonly counts = input.required<MessageCounts>();

  readonly queryChange = output<string>();
  /** Nome tecnico della mod, o `null` per «Tutte le mod». */
  readonly modChange = output<string | null>();
  readonly impactChange = output<ImpactFilter>();
  readonly levelChange = output<string | null>();
  /** Emesso da «Azzera i filtri» («reset» sarebbe il nome di un evento nativo del DOM). */
  readonly cleared = output();

  protected readonly impactOptions = IMPACT_OPTIONS;
  protected readonly active = computed(() => hasActiveFilters(this.filters()));

  /** Messaggi di ogni pulsante: «Tutti» è la somma, «Non classificati» ha il suo numero. */
  protected readonly impactCounts = computed<Readonly<Record<ImpactFilter, number>>>(() => {
    const { alto, medio, basso, unclassified } = this.counts();
    return {
      tutti: alto + medio + basso + unclassified,
      alto,
      medio,
      basso,
      'non-classificati': unclassified,
    };
  });

  protected onSearch(event: Event): void {
    this.queryChange.emit(event.target instanceof HTMLInputElement ? event.target.value : '');
  }

  protected onMod(event: Event): void {
    this.modChange.emit(selectedValue(event));
  }

  protected onLevel(event: Event): void {
    this.levelChange.emit(selectedValue(event));
  }
}
