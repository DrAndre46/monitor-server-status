import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { StatusResponse } from '../../../shared/api-types';
import { Panel } from './panel';

/** Dati della partita del feed, presenti solo se il feed la riporta. */
export type GameServer = NonNullable<StatusResponse['server']>;

interface Row {
  readonly label: string;
  readonly value: string;
}

// Prima del primo controllo le voci ci sono già, con «—»: la pagina non salta quando arriva il dato
function rowsOf(server: GameServer | null): Row[] {
  return [
    { label: 'Nome', value: server?.name ?? '—' },
    { label: 'Mappa', value: server?.mapName ?? '—' },
    { label: 'Versione', value: server?.version ?? '—' },
    { label: 'Slot', value: server ? `${server.slotsUsed} / ${server.slotsTotal}` : '—' },
  ];
}

/**
 * Pannello «Partita»: nome, mappa, versione e slot occupati (R-12, 02-design.md §9.2).
 * L'anello degli slot arriva con T-33 e l'immagine della mappa con T-14.
 */
@Component({
  selector: 'app-server-summary',
  imports: [Panel],
  templateUrl: './server-summary.html',
  styleUrl: './server-summary.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ServerSummary {
  /** `server` dell'ultimo stato valido; null se il feed non riporta la partita. */
  readonly server = input.required<GameServer | null>();
  /** Falso finché non è arrivato il primo stato: allora `server` null non vuol dire «nessuna partita». */
  readonly loaded = input.required<boolean>();

  // null = il feed ha risposto senza partita (D-57)
  protected readonly rows = computed(() => {
    const server = this.server();
    if (this.loaded() && server === null) return null;
    return rowsOf(server);
  });
}
