import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Icon } from './icon';

/**
 * Pulsante «Analizza log» (R-40, 02-design.md §9.2): durante la richiesta mostra l'avanzamento, poi resta
 * spento per 60 s con i secondi che scendono (D-07). Non conosce lo store: riceve lo stato e dice solo
 * «premuto», così lo si prova da solo e lo si può mettere in altre pagine.
 */
@Component({
  selector: 'app-analyze-button',
  imports: [Icon],
  templateUrl: './analyze-button.html',
  styleUrl: './analyze-button.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AnalyzeButton {
  /** Vero mentre la richiesta è in corso. */
  readonly loading = input.required<boolean>();
  /** Secondi prima che il pulsante torni attivo; 0 = attivo. */
  readonly cooldownSec = input.required<number>();
  /** Prima di un'analisi il pulsante è in evidenza (D-69). */
  readonly emphasized = input(false);

  readonly pressed = output();

  // `aria-disabled` e non `disabled`: un pulsante disabilitato perde il focus, e chi lo preme da tastiera
  // si ritrova all'inizio della pagina. Così resta a fuoco e il clic si ignora qui sotto (D-89)
  protected readonly disabled = computed(() => this.loading() || this.cooldownSec() > 0);

  protected press(): void {
    if (!this.disabled()) this.pressed.emit();
  }

  // Durante la richiesta vale quella: l'attesa dei 60 s parte dal clic (R-40), ma non è ancora da mostrare
  protected readonly label = computed(() => {
    if (this.loading()) return 'Analisi in corso…';
    const seconds = this.cooldownSec();
    return seconds > 0 ? `Riprova tra ${seconds} s` : 'Analizza log';
  });

  // Il testo da solo («Riprova tra 42 s») non dice a cosa si riferisce: il nome per gli screen reader sì
  protected readonly accessibleName = computed(() => {
    if (this.loading()) return 'Analisi del log in corso';
    const seconds = this.cooldownSec();
    return seconds > 0 ? `Analizza log: disponibile tra ${seconds} s` : null;
  });
}
