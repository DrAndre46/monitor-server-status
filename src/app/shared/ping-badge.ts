import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { StatusResponse } from '../../../shared/api-types';

// Il badge è corto; il title spiega da dove viene la misura (R-13)
const METHODS = {
  tcp: { label: 'TCP', title: 'Connessione TCP alla porta di gioco' },
  feed: { label: 'feed', title: 'La porta di gioco non risponde: tempo di risposta del feed' },
} as const;

/** Latenza tra il sito e il server, in ms, con il metodo di misura (R-13, 02-design.md §9.2). */
@Component({
  selector: 'app-ping-badge',
  templateUrl: './ping-badge.html',
  styleUrl: './ping-badge.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PingBadge {
  /** `ping` di StatusResponse; null se né il TCP né il feed hanno risposto. */
  readonly ping = input.required<StatusResponse['ping']>();

  protected readonly view = computed(() => {
    const ping = this.ping();
    if (ping === null) return null;
    return { ms: `${Math.round(ping.ms)} ms`, ...METHODS[ping.method] };
  });
}
