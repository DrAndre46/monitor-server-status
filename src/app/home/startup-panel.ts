import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { StartupProgress } from '../../../shared/api-types';
import { Panel } from '../shared/panel';

/** Nome di ogni fase dell'avvio (02-design.md §4.2, D-57). */
export const PHASE_LABELS: Record<StartupProgress['phase'], string> = {
  PROCESSO: 'Avvio del processo',
  RETE: 'Avvio della rete',
  MAPPA: 'Caricamento della mappa',
  QUASI_PRONTO: 'Quasi pronto',
};

// "45 s", "3 min", "2 min 10 s"
function formatElapsed(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  if (sec < 60) return `${sec} s`;
  const minutes = Math.floor(sec / 60);
  const rest = sec % 60;
  return rest === 0 ? `${minutes} min` : `${minutes} min ${rest} s`;
}

/**
 * Avanzamento dell'avvio del server, a tutta larghezza sotto gli indicatori, solo in IN_AVVIO
 * (R-10, 02-design.md §9.4). I dati veri arrivano con T-28; fino ad allora si prova con dati di prova (D-57).
 */
@Component({
  selector: 'app-startup-panel',
  imports: [Panel],
  templateUrl: './startup-panel.html',
  styleUrl: './startup-panel.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StartupPanel {
  readonly startup = input.required<StartupProgress>();

  // La percentuale è una stima (§4.2): la si tiene tra 0 e 100 e senza decimali
  protected readonly percent = computed(() =>
    Math.min(100, Math.max(0, Math.round(this.startup().percent))),
  );
  protected readonly phase = computed(() => PHASE_LABELS[this.startup().phase]);
  protected readonly elapsed = computed(() => formatElapsed(this.startup().elapsedSec));
}
