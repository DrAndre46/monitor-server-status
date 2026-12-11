import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  ElementRef,
  computed,
  inject,
  input,
  viewChild,
} from '@angular/core';
import type { StatusResponse } from '../../../shared/api-types';
import { prefersReducedMotion } from '../core/motion';
import { formatTime } from './format';
import { Icon } from './icon';
import { PingBadge } from './ping-badge';
import { ServerCommands, type LastSave } from './server-commands';

/**
 * Dettagli dello stato a tutto schermo, aperti dalla scheda «Stato» (J, D-94). Mostra solo dati già in
 * `GET /api/status`, quindi per leggere non chiede nulla al server. In fondo ci sono i comandi della partita
 * (Riavvia e Ferma, R-44, D-111). Si apre allargandosi dal riquadro della scheda
 * («container transform» di M3) e si richiude con ✕ o Esc. È un <dialog> modale: focus ed Esc li gestisce
 * il browser.
 */
@Component({
  selector: 'app-status-details',
  imports: [Icon, PingBadge, ServerCommands],
  templateUrl: './status-details.html',
  styleUrl: './status-details.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatusDetails {
  readonly status = input.required<StatusResponse>();
  /** Etichetta dello stato, la stessa della scheda. */
  readonly label = input.required<string>();
  /** Nota e ora di accensione, la stessa riga della scheda. */
  readonly support = input.required<string | null>();
  /** Vero se l'ultima richiesta è fallita: il dato va segnato come vecchio (R-05, P-09). */
  readonly stale = input.required<boolean>();
  /** Ultimo salvataggio letto dall'ultima analisi del log, per il dialogo dei comandi; null se non noto. */
  readonly lastSave = input<LastSave | null>(null);

  protected readonly facts = computed(() => {
    const status = this.status();
    const server = status.server;
    return {
      players: server === null ? '—' : `${server.slotsUsed} / ${server.slotsTotal}`,
      mods: status.activeModCount === null ? '—' : String(status.activeModCount),
      game: server?.name ?? '—',
      map: server?.mapName ?? '—',
      version: server?.version ?? '—',
      checkedAt: formatTime(status.checkedAt) ?? '—',
    };
  });

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly view = inject(DOCUMENT).defaultView;

  /** Apre i dettagli facendoli crescere dal riquadro `origin`. */
  open(origin: Element): void {
    const dialog = this.dialog().nativeElement;
    const box = origin.getBoundingClientRect();
    const width = this.view?.innerWidth ?? 0;
    const height = this.view?.innerHeight ?? 0;
    // Quanto il riquadro della scheda dista dai quattro lati dello schermo: da lì parte il ritaglio
    dialog.style.setProperty('--from-top', `${box.top}px`);
    dialog.style.setProperty('--from-right', `${width - box.right}px`);
    dialog.style.setProperty('--from-bottom', `${height - box.bottom}px`);
    dialog.style.setProperty('--from-left', `${box.left}px`);
    dialog.classList.remove('closing');
    dialog.showModal();
  }

  /** Chiude dopo aver ristretto i dettagli verso la scheda; subito se si vuole meno movimento. */
  close(): void {
    const dialog = this.dialog().nativeElement;
    if (prefersReducedMotion(this.view)) {
      dialog.close();
      return;
    }
    const done = (event: Event): void => {
      // Le animazioni dei figli (l'onda del pulsante ✕) risalgono fin qui: conta solo quella del dialog
      if (event.target !== dialog) return;
      dialog.removeEventListener('animationend', done);
      dialog.classList.remove('closing');
      dialog.close();
    };
    dialog.addEventListener('animationend', done);
    dialog.classList.add('closing');
  }

  // Esc: il browser chiuderebbe di scatto, si passa dalla chiusura animata
  protected onCancel(event: Event): void {
    event.preventDefault();
    this.close();
  }
}
