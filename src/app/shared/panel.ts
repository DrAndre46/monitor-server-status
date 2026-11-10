import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Pannello della griglia della Home: titolo, azioni e corpo (02-design.md §9.2).
 * Azioni e corpo arrivano dal contenuto: le azioni con l'attributo `panel-actions`, il resto è il corpo.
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
