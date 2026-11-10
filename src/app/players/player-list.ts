import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Player, PlayerVehicle, StatusResponse } from '../../../shared/api-types';
import { Panel } from '../shared/panel';

// Numeri all'italiana con due decimali e senza punto delle migliaia («3096,56», come in D-68)
const LEVEL = new Intl.NumberFormat('it-IT', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: false,
});

/**
 * Pannello «Giocatori online»: per ogni giocatore nome, badge Admin, «connesso da X min» e, se guida,
 * veicolo, livelli e Aiuto automatico (R-20, D-68, 02-design.md §9.2). Mai le coordinate.
 * Lo usa la pagina Utenti online: i testi sono scritti qui una volta sola.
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

  // Gli slot ci sono solo se il feed riporta la partita: senza, non si inventano (P-09)
  protected readonly slotsUsed = computed(() => {
    const server = this.status()?.server;
    return server ? `${server.slotsUsed} su ${server.slotsTotal} slot` : null;
  });

  protected readonly slotsFree = computed(() => {
    const server = this.status()?.server;
    if (!server) return null;
    const free = Math.max(0, server.slotsTotal - server.slotsUsed);
    return `${free} ${free === 1 ? 'slot libero' : 'slot liberi'} su ${server.slotsTotal}`;
  });

  // `uptime` del feed è in minuti (V-3): si mostra sempre in minuti, anche oltre l'ora (D-59)
  protected duration(player: Player): string {
    return `connesso da ${player.connectedMinutes} min`;
  }

  // «categoria · tipo», come li dà il feed
  protected kind(vehicle: PlayerVehicle): string {
    return `${vehicle.category} · ${vehicle.type}`;
  }

  // «DIESEL 308,97 · AIR 3096,56»; «—» se il feed non ha dato i livelli
  protected levels(vehicle: PlayerVehicle): string {
    if (vehicle.levels.length === 0) return '—';
    return vehicle.levels.map((l) => `${l.fillType} ${LEVEL.format(l.level)}`).join(' · ');
  }

  // `null` = il feed non dice se l'AI è attiva: «—», non «no» (P-09)
  protected ai(vehicle: PlayerVehicle): string {
    if (vehicle.isAiActive === null) return '—';
    return vehicle.isAiActive ? 'sì' : 'no';
  }
}
