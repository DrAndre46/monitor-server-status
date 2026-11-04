import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Player, StatusResponse } from '../../../shared/api-types';
import { Panel } from '../shared/panel';

/**
 * Pannello «Giocatori online»: nome, badge Admin e «connesso da X min» (R-20, 02-design.md §9.2).
 * Lo usano la pagina Utenti online e la Home, quindi i testi sono scritti una volta sola.
 */
@Component({
  selector: 'app-player-list',
  imports: [Panel],
  templateUrl: './player-list.html',
  styleUrl: './player-list.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlayerList {
  /** Ultimo stato valido dello StatusStore; null finché non è arrivato il primo. */
  readonly status = input.required<StatusResponse | null>();

  // Tre casi distinti (D-59): senza partita l'elenco vuoto non vuol dire «nessuno», vuol dire «non lo so» (P-09)
  protected readonly message = computed(() => {
    const status = this.status();
    if (status === null) return '—';
    if (status.server === null) return 'Nessuna partita attiva';
    return status.players.length === 0 ? 'Nessun giocatore connesso' : null;
  });

  // L'ordine è quello del feed (D-59)
  protected readonly players = computed<readonly Player[]>(() =>
    this.message() === null ? (this.status()?.players ?? []) : [],
  );

  // `uptime` del feed è in minuti (V-3): si mostra sempre in minuti, anche oltre l'ora (D-59)
  protected duration(player: Player): string {
    return `connesso da ${player.connectedMinutes} min`;
  }
}
