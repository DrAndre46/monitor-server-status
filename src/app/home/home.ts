import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { LogAnalysis, StatusResponse } from '../../../shared/api-types';
import { AnalysisStore } from '../core/analysis-store';
import { StatusStore } from '../core/status-store';
import { CountUp } from '../shared/count-up';
import { formatTime } from '../shared/format';
import { KpiCard } from '../shared/kpi-card';
import { PingBadge } from '../shared/ping-badge';
import { ServerSummary } from '../shared/server-summary';
import { StatusKpi } from '../shared/status-kpi';
import { LogSummaryPanel } from './log-summary-panel';
import { StartupPanel } from './startup-panel';

interface KpiText {
  readonly value: string;
  readonly support: string | null;
}

// Il valore sono gli slot del feed, come lo stato (§4.1); i testi sono quelli di D-57
function playersKpi(status: StatusResponse | null): KpiText {
  if (status === null) return { value: '—', support: null };
  const server = status.server;
  if (server === null) return { value: '—', support: 'Nessuna partita attiva' };
  return {
    value: `${server.slotsUsed} / ${server.slotsTotal}`,
    support: server.slotsUsed === 0 ? 'Nessun giocatore connesso' : 'slot occupati',
  };
}

// Indicatore «Errori nel log»: i messaggi ad alto impatto dell'ultima analisi (§9.6, D-69)
function errorsKpi(analysis: LogAnalysis | null): KpiText {
  // Lo 0 prima di un'analisi non è un risultato: la riga sotto lo dice (P-09, D-97)
  if (analysis === null) return { value: '0', support: 'Nessuna analisi: usa Analizza log' };
  const time = formatTime(analysis.analyzedAt);
  return {
    value: String(analysis.totals.alto),
    support: time === null ? 'Analizzato' : `Analizzato alle ${time}`,
  };
}

/**
 * Home: riga di indicatori, avanzamento dell'avvio e pannelli Ultimo log e Mappa (D-30, D-67, D-69,
 * 02-design.md §9.6). L'elenco dei giocatori non è qui: sta solo nella pagina Utenti online (D-67).
 * Lo stato arriva dallo StatusStore della shell, lo stesso della topbar: una sola richiesta ogni 60 s.
 * L'analisi del log arriva dall'AnalysisStore, che la tiene anche in sessionStorage (R-14).
 */
@Component({
  selector: 'app-home',
  imports: [StatusKpi, KpiCard, CountUp, PingBadge, StartupPanel, LogSummaryPanel, ServerSummary],
  templateUrl: './home.html',
  styleUrl: './home.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Home {
  private readonly store = inject(StatusStore);
  private readonly analysisStore = inject(AnalysisStore);

  protected readonly status = this.store.status;
  protected readonly stale = this.store.isStale;
  protected readonly players = computed(() => playersKpi(this.status()));
  protected readonly ping = computed(() => this.status()?.ping ?? null);
  protected readonly server = computed(() => this.status()?.server ?? null);
  protected readonly modCount = computed(() => {
    const count = this.status()?.activeModCount ?? null;
    return count === null ? '—' : String(count);
  });
  protected readonly errors = computed(() => errorsKpi(this.analysisStore.analysis()));
  // Ora di avvio e ora dell'analisi da cui viene, per «Acceso alle…» dello Stato quando l'API non la dà (D-82)
  protected readonly startFromAnalysis = computed(() => {
    const analysis = this.analysisStore.analysis();
    const startedAt = analysis?.session.startedAt ?? null;
    return analysis === null || startedAt === null
      ? null
      : { startedAt, analyzedAt: analysis.analyzedAt };
  });
  // Ultimo salvataggio dell'ultima analisi, per il dialogo di Ferma e Riavvia (R-44)
  protected readonly lastSave = computed(() => {
    const analysis = this.analysisStore.analysis();
    const savedAt = analysis?.session.lastSaveAt ?? null;
    return analysis === null || savedAt === null
      ? null
      : { savedAt, analyzedAt: analysis.analyzedAt };
  });
  // Il pannello dell'avvio compare solo in IN_AVVIO (§9.4); l'API lo valorizza da T-28
  protected readonly startup = computed(() => {
    const status = this.status();
    return status?.state === 'IN_AVVIO' ? status.startup : null;
  });
}
