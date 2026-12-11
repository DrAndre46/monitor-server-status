import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { ServerState, StatusResponse } from '../../../shared/api-types';
import type { IconName } from './icon';
import { formatTime } from './format';
import { KpiCard } from './kpi-card';
import type { LastSave } from './server-commands';
import { StatusDetails } from './status-details';
import { Tractor } from './tractor';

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

// Riga di supporto quando l'API non manda note (D-57). In attesa la nota arriva sempre dall'API.
// In gioco nessun testo: i giocatori stanno nell'indicatore «Giocatori» e resta solo «Acceso alle…» (D-67)
function defaultSupport(status: StatusResponse): string | null {
  switch (status.state) {
    case 'IN_GIOCO':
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

/** Ora di avvio ricavata dall'analisi del log, con l'ora dell'analisi che la dà (R-11, D-82). */
export interface StartFromAnalysis {
  readonly startedAt: string;
  readonly analyzedAt: string;
}

/**
 * Primo indicatore della riga: stato del server con icona, etichetta, punto e bordo del colore dello stato
 * (R-10, R-11, D-31, 02-design.md §9.4). Toccandolo si aprono i dettagli (J); in «In gioco» il pallino
 * pulsa (F) e un trattore entra nella scheda (K, D-94). I pulsanti Riavvia e Ferma stanno nei dettagli,
 * non sulla scheda (R-44, D-111).
 */
@Component({
  selector: 'app-status-kpi',
  imports: [KpiCard, StatusDetails, Tractor],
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
  /** Avvio letto dall'ultima analisi del log; null se non c'è un'analisi (D-82). */
  readonly startFromAnalysis = input<StartFromAnalysis | null>(null);
  /** Ultimo salvataggio letto dall'ultima analisi, per i dettagli (dialogo di Ferma e Riavvia, R-44); null se non noto. */
  readonly lastSave = input<LastSave | null>(null);

  protected readonly view = computed(() => {
    const status = this.status();
    return status === null ? null : STATE_VIEWS[status.state];
  });

  protected readonly accent = computed(() => {
    const view = this.view();
    return view === null ? null : `var(${view.color})`;
  });

  // Le animazioni di «In gioco» solo con un dato fresco: un dato vecchio non deve sembrare vivo (P-09)
  protected readonly playing = computed(() => this.status()?.state === 'IN_GIOCO' && !this.stale());

  // Prima la nota dell'API, poi il testo dello stato; in più l'ora di accensione, se nota (R-11, D-57, D-67).
  // In M1 l'ora non è mai nota (runningSince è null), quindi in gioco la riga è vuota e KpiCard non la mostra
  protected readonly support = computed(() => {
    const status = this.status();
    if (status === null) return this.stale() ? 'Nessun dato disponibile' : 'In aggiornamento…';
    const main = status.notes[0] ?? defaultSupport(status);
    const since =
      status.runningSince === null
        ? this.sinceFromAnalysis(status)
        : `Acceso alle ${TIME.format(new Date(status.runningSince))}`;
    const parts = [main, since].filter((part) => part !== null);
    return parts.length > 0 ? parts.join(' · ') : null;
  });

  // Il log dice quando è partita l'ultima sessione, ma l'analisi può essere più vecchia di un riavvio:
  // per questo il testo dichiara da quale analisi viene (R-11, P-09). Solo a server acceso: con la partita
  // ferma o irraggiungibile l'avvio di una vecchia analisi non è più quello di adesso
  private sinceFromAnalysis(status: StatusResponse): string | null {
    const found = this.startFromAnalysis();
    if (found === null || (status.state !== 'IN_GIOCO' && status.state !== 'IN_ATTESA'))
      return null;
    const started = formatTime(found.startedAt);
    const analyzed = formatTime(found.analyzedAt);
    return started === null || analyzed === null
      ? null
      : `Acceso alle ${started} · da analisi delle ${analyzed}`;
  }
}
