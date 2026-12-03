import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AnalysisStore } from '../core/analysis-store';
import { formatTime } from '../shared/format';
import { Panel } from '../shared/panel';
import { LogFilters } from './log-filters';
import { LogGroupList } from './log-group-list';
import {
  NO_FILTERS,
  buildLogIndex,
  buildLogView,
  countByImpact,
  countMessages,
  hasActiveFilters,
  levelOptions,
  modOptions,
  type ImpactFilter,
  type LogFilterState,
} from './log-view';

// Stesso testo della pagina Mod (D-77, D-82): il sito rimanda ad «Analizza log» solo dove sta il pulsante, la Home
const NO_ANALYSIS = 'Nessuna analisi: usa «Analizza log» nella Home.';

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * Pagina Log (R-41, R-42, R-43, 02-design.md §9.1, D-83): i messaggi dell'ultima analisi, con filtri per mod,
 * impatto e livello, ricerca testuale e gruppi espandibili. I dati vengono dall'AnalysisStore, fatta dalla Home:
 * la pagina non fa richieste all'API. Il filtro per mod sta nell'indirizzo (`/log?mod=NOME`), così i link dalla
 * pagina Mod (T-27) e il ricaricamento lo mantengono; gli altri filtri restano nella pagina.
 */
@Component({
  selector: 'app-log',
  imports: [Panel, LogFilters, LogGroupList, RouterLink],
  templateUrl: './log.html',
  styleUrl: './log.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Log {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly analysis = inject(AnalysisStore).analysis;
  protected readonly noAnalysis = NO_ANALYSIS;

  // L'indirizzo è la fonte del filtro per mod: anche la sidebar («Log» senza `?mod=`) lo azzera da fuori
  private readonly queryParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  private readonly mod = computed(() => {
    const value = this.queryParams().get('mod');
    return value === null || value === '' ? null : value;
  });
  private readonly impact = signal<ImpactFilter>('tutti');
  private readonly level = signal<string | null>(null);
  private readonly query = signal('');

  protected readonly filters = computed<LogFilterState>(() => ({
    mod: this.mod(),
    impact: this.impact(),
    level: this.level(),
    query: this.query(),
  }));

  // Si prepara una volta per analisi: ricerca e filtri non rifanno i testi normalizzati a ogni tasto
  private readonly index = computed(() => buildLogIndex(this.analysis()?.groups ?? []));
  protected readonly view = computed(() => buildLogView(this.index(), this.filters()));
  protected readonly mods = computed(() => modOptions(this.index(), this.filters()));
  protected readonly levels = computed(() => levelOptions(this.index()));
  // Numeri del filtro Impatto, secondo gli altri filtri (D-99), e messaggi dell'intera analisi per il «su N»
  protected readonly impactCounts = computed(() => countByImpact(this.index(), this.filters()));
  private readonly totals = computed(() => countMessages(this.index()));

  /** «Analizzato alle 21:08 · log_….txt»: l'ora dell'ultimo dato è sempre in vista (R-05). */
  protected readonly analyzedLabel = computed(() => {
    const analysis = this.analysis();
    if (analysis === null) return null;
    const time = formatTime(analysis.analyzedAt);
    return `${time === null ? '' : `Analizzato alle ${time} · `}${analysis.file.name}`;
  });

  // «12 messaggi in 3 gruppi», con «su 1038» quando un filtro ne nasconde una parte
  protected readonly summary = computed(() => {
    const view = this.view();
    const messages = view.reduce((sum, section) => sum + section.messages, 0);
    const groups = view.reduce((sum, section) => sum + section.entries.length, 0);
    const counts = this.totals();
    const total = counts.alto + counts.medio + counts.basso + counts.unclassified;
    const shown = `${plural(messages, 'messaggio', 'messaggi')} in ${plural(groups, 'gruppo', 'gruppi')}`;
    return hasActiveFilters(this.filters()) ? `${shown} (su ${total})` : shown;
  });

  /** Testo al posto dell'elenco quando non c'è nulla da mostrare; null altrimenti. */
  protected readonly emptyMessage = computed<string | null>(() => {
    if (this.view().length > 0) return null;
    if (this.index().length === 0) return 'Nessun errore né avviso nell’ultimo log.';
    const mod = this.mod();
    // La mod dell'indirizzo non ha messaggi, e nessun altro filtro spiega il vuoto
    if (mod !== null && !this.index().some((entry) => entry.mod === mod)) {
      return `Nessun messaggio per «${mod}» nell’ultimo log.`;
    }
    return 'Nessun messaggio con questi filtri.';
  });

  protected setMod(mod: string | null): void {
    // `merge` con `null` toglie il parametro; `replaceUrl` evita una voce di cronologia a ogni scelta
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { mod },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected reset(): void {
    this.impact.set(NO_FILTERS.impact);
    this.level.set(NO_FILTERS.level);
    this.query.set(NO_FILTERS.query);
    this.setMod(null);
  }

  protected setImpact(impact: ImpactFilter): void {
    this.impact.set(impact);
  }

  protected setLevel(level: string | null): void {
    this.level.set(level);
  }

  protected setQuery(query: string): void {
    this.query.set(query);
  }
}
