import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { Icon, type IconName } from './icon';

/**
 * Indicatore della riga della Home: etichetta, valore grande, riga di supporto e icona (02-design.md §9.2).
 * Il valore arriva dal contenuto (`<ng-content>`, come ng-transclude in AngularJS), così può essere
 * un testo o un componente, per esempio il PingBadge.
 * Chi lo usa può colorare bordo e icona con la variabile `--kpi-accent` (lo fa StatusKpi, §9.4) e aggiungere
 * un contenuto sotto la riga di supporto con l'attributo `card-footer` (il trattore, D-94).
 */
@Component({
  selector: 'app-kpi-card',
  imports: [Icon],
  templateUrl: './kpi-card.html',
  styleUrl: './kpi-card.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KpiCard {
  readonly label = input.required<string>();
  readonly icon = input<IconName | null>(null);
  readonly support = input<string | null>(null);
}
