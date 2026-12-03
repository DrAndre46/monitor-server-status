import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/**
 * Campo di ricerca delle liste della pagina Mod (R-30, D-99): campo nativo con la sua etichetta, nello stile
 * a contorno di Material 3 (classe `.text-field` di base.css, D-100). Non tiene lo stato: lo riceve e comunica
 * ogni cambiamento.
 */
@Component({
  selector: 'app-search-field',
  templateUrl: './search-field.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'text-field' },
})
export class SearchField {
  /** `id` del campo: diverso per ogni ricerca della pagina. */
  readonly fieldId = input.required<string>();
  readonly label = input.required<string>();
  readonly value = input.required<string>();
  readonly valueChange = output<string>();

  protected onInput(event: Event): void {
    this.valueChange.emit(event.target instanceof HTMLInputElement ? event.target.value : '');
  }
}
