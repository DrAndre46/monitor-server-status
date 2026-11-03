import { ChangeDetectionStrategy, Component } from '@angular/core';

/** Home provvisoria: dopo il login si arriva qui. Indicatori e pannelli arrivano con T-12. */
@Component({
  selector: 'app-home',
  templateUrl: './home.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Home {}
