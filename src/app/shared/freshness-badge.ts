import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Icon } from './icon';

// Ora locale del browser, 24 ore: "21:22". Intl evita di registrare il locale italiano in Angular
const TIME = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });

/** Ora dell'ultimo controllo riuscito, oppure "non aggiornato" se l'ultimo è fallito (R-05, P-09). */
@Component({
  selector: 'app-freshness-badge',
  imports: [Icon],
  templateUrl: './freshness-badge.html',
  styleUrl: './freshness-badge.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.stale]': 'stale()' },
})
export class FreshnessBadge {
  /** `checkedAt` dell'ultimo stato valido (ISO), null se non è ancora arrivato nessun dato. */
  readonly checkedAt = input.required<string | null>();
  readonly stale = input.required<boolean>();

  protected readonly label = computed(() => {
    const at = this.checkedAt();
    const time = at === null ? null : TIME.format(new Date(at));
    // Anche quando il dato è vecchio se ne mostra l'ora: così si sa quanto è vecchio (R-05)
    if (this.stale()) {
      return time === null ? 'non aggiornato' : `non aggiornato · dato delle ${time}`;
    }
    return time === null ? 'in aggiornamento…' : `aggiornato alle ${time}`;
  });
}
