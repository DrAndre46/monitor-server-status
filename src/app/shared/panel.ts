import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Pannello della griglia della Home: titolo, azioni e corpo (02-design.md §9.2).
 * Arrivano dal contenuto: la riga sotto il titolo con l'attributo `panel-subtitle` (D-99), le azioni accanto
 * al titolo con `panel-actions`, ciò che precede il titolo (una freccia «Indietro») con `panel-leading` (D-122);
 * il resto è il corpo.
 */
@Component({
  selector: 'app-panel',
  templateUrl: './panel.html',
  styleUrl: './panel.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Panel {
  readonly heading = input.required<string>();
}
