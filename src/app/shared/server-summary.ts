import { ChangeDetectionStrategy, Component, computed, effect, input, signal } from '@angular/core';
import type { StatusResponse } from '../../../shared/api-types';
import { Panel } from './panel';

/** Dati della partita del feed, presenti solo se il feed la riporta. */
export type GameServer = NonNullable<StatusResponse['server']>;

interface Row {
  readonly label: string;
  readonly value: string;
}

/** Cosa mostra il riquadro della mappa: «—» prima del primo dato, l'immagine o il segnaposto. */
type MapView = 'pending' | 'image' | 'failed';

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
 * Pannello «Partita»: immagine della mappa, nome, mappa, versione e slot occupati (R-12, 02-design.md §9.2).
 * L'immagine passa da `/api/map`, così il browser non chiama mai il server GIANTS (P-04).
 * L'anello degli slot arriva con T-33.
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

  // L'immagine si chiede solo se il feed riporta la partita: senza, il server non la può dare (D-62)
  protected readonly mapName = computed(() => this.server()?.mapName ?? null);

  // Vero dopo un errore di caricamento: resta tale a ogni aggiornamento della stessa partita (D-62)
  protected readonly mapFailed = signal(false);

  protected readonly mapView = computed<MapView>(() => {
    if (this.mapName() === null) return 'pending';
    return this.mapFailed() ? 'failed' : 'image';
  });
  protected readonly mapAlt = computed(() => `Mappa di ${this.mapName() ?? ''}`);

  constructor() {
    // Senza partita l'errore si dimentica, così quando la partita riparte l'immagine si richiede.
    // Un effect e non linkedSignal: senza partita il template non legge mapFailed, e linkedSignal
    // si aggiornerebbe solo alla lettura successiva, quando la partita c'è già di nuovo
    effect(() => {
      if (this.mapName() === null) this.mapFailed.set(false);
    });
  }
}
