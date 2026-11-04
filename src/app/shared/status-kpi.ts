import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { ServerState, StatusResponse } from '../../../shared/api-types';
import type { IconName } from './icon';
import { KpiCard } from './kpi-card';

interface StateView {
  readonly label: string;
  readonly icon: IconName;
  /** Token di colore dello stato (§9.5): mai un colore scritto a mano. */
  readonly color: string;
}

/** Etichetta, icona e colore di ogni stato (02-design.md §9.4): il colore non è mai l'unico indicatore (P-08). */
export const STATE_VIEWS: Record<ServerState, StateView> = {
  IN_GIOCO: { label: 'In gioco', icon: 'play', color: '--status-playing' },
  IN_ATTESA: { label: 'In attesa di giocatori', icon: 'pause', color: '--status-waiting' },
  IN_AVVIO: { label: 'In avvio', icon: 'sync', color: '--status-starting' },
  FERMA: { label: 'Partita ferma', icon: 'stop', color: '--status-stopped' },
  IRRAGGIUNGIBILE: { label: 'Irraggiungibile', icon: 'antenna-off', color: '--status-unreachable' },
};

// Ora locale del browser, 24 ore, come FreshnessBadge
const TIME = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });

// Riga di supporto quando l'API non manda note (D-57). In attesa la nota arriva sempre dall'API
function defaultSupport(status: StatusResponse): string | null {
  switch (status.state) {
    case 'IN_GIOCO': {
      if (status.server === null) return null;
      const { slotsUsed, slotsTotal } = status.server;
      const players = slotsUsed === 1 ? 'giocatore connesso' : 'giocatori connessi';
      return `${slotsUsed} ${players} su ${slotsTotal}`;
    }
    case 'IN_ATTESA':
      return null;
    case 'IN_AVVIO':
      return 'Il server si sta avviando';
    case 'FERMA':
      return 'Il server risponde, ma la partita non è avviata';
    case 'IRRAGGIUNGIBILE':
      return 'Il server non risponde';
  }
}

/**
 * Primo indicatore della riga: stato del server con icona, etichetta, punto e bordo del colore dello stato
 * (R-10, R-11, D-31, 02-design.md §9.4).
 */
@Component({
  selector: 'app-status-kpi',
  imports: [KpiCard],
  templateUrl: './status-kpi.html',
  styleUrl: './status-kpi.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // La variabile passa per eredità a KpiCard, che ne colora bordo e icona
  host: { '[style.--kpi-accent]': 'accent()', '[attr.data-state]': 'status()?.state ?? null' },
})
export class StatusKpi {
  /** Ultimo stato valido; null prima del primo dato. */
  readonly status = input.required<StatusResponse | null>();
  /** Vero se l'ultima richiesta è fallita (R-05). */
  readonly stale = input.required<boolean>();

  protected readonly view = computed(() => {
    const status = this.status();
    return status === null ? null : STATE_VIEWS[status.state];
  });

  protected readonly accent = computed(() => {
    const view = this.view();
    return view === null ? null : `var(${view.color})`;
  });

  // Prima la nota dell'API, poi il testo dello stato; in più l'ora di accensione, se nota (R-11, D-57)
  protected readonly support = computed(() => {
    const status = this.status();
    if (status === null) return this.stale() ? 'Nessun dato disponibile' : 'In aggiornamento…';
    const main = status.notes[0] ?? defaultSupport(status);
    const since =
      status.runningSince === null
        ? null
        : `Acceso alle ${TIME.format(new Date(status.runningSince))}`;
    const parts = [main, since].filter((part) => part !== null);
    return parts.length > 0 ? parts.join(' · ') : null;
  });
}
