import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/**
 * Campo di ricerca delle liste della pagina Mod (R-30, D-99): campo nativo con la sua etichetta. Con
 * `labelInside` l'etichetta si vede dentro il campo vuoto, come testo di suggerimento, e resta comunque il
 * nome del campo per gli screen reader. Non tiene lo stato: lo riceve e comunica ogni cambiamento.
 */
@Component({
  selector: 'app-search-field',
  templateUrl: './search-field.html',
  styleUrl: './search-field.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SearchField {
  /** `id` del campo: diverso per ogni ricerca della pagina. */
  readonly fieldId = input.required<string>();
  readonly label = input.required<string>();
  readonly labelInside = input(false);
  readonly value = input.required<string>();
  readonly valueChange = output<string>();

  protected onInput(event: Event): void {
    this.valueChange.emit(event.target instanceof HTMLInputElement ? event.target.value : '');
  }
}
