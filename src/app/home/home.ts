import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import type { StatusResponse } from '../../../shared/api-types';
import { StatusStore } from '../core/status-store';
import { KpiCard } from '../shared/kpi-card';
import { PingBadge } from '../shared/ping-badge';
import { ServerSummary } from '../shared/server-summary';
import { StatusKpi } from '../shared/status-kpi';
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

/**
 * Home: riga di indicatori, avanzamento dell'avvio e pannello Mappa (D-30, D-67, 02-design.md §9.6).
 * L'elenco dei giocatori non è qui: sta solo nella pagina Utenti online (D-67).
 * I dati arrivano dallo StatusStore della shell, lo stesso della topbar: una sola richiesta ogni 60 s.
 * Il pannello Ultimo log arriva con T-23.
 */
@Component({
  selector: 'app-home',
  imports: [StatusKpi, KpiCard, PingBadge, StartupPanel, ServerSummary],
  templateUrl: './home.html',
  styleUrl: './home.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Home {
  private readonly store = inject(StatusStore);

  protected readonly status = this.store.status;
  protected readonly stale = this.store.isStale;
  protected readonly players = computed(() => playersKpi(this.status()));
  protected readonly ping = computed(() => this.status()?.ping ?? null);
  protected readonly server = computed(() => this.status()?.server ?? null);
  protected readonly modCount = computed(() => {
    const count = this.status()?.activeModCount ?? null;
    return count === null ? '—' : String(count);
  });
  // Il pannello dell'avvio compare solo in IN_AVVIO (§9.4); l'API lo valorizza da T-28
  protected readonly startup = computed(() => {
    const status = this.status();
    return status?.state === 'IN_AVVIO' ? status.startup : null;
  });
}
