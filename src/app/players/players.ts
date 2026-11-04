import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { StatusStore } from '../core/status-store';
import { PlayerList } from './player-list';

/**
 * Pagina Utenti online: un solo pannello con l'elenco (R-20, 02-design.md §9.6).
 * I dati arrivano dallo StatusStore della shell: nessuna richiesta in più rispetto alla Home.
 */
@Component({
  selector: 'app-players',
  imports: [PlayerList],
  templateUrl: './players.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Players {
  protected readonly status = inject(StatusStore).status;
}
