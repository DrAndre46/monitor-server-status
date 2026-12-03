import { ChangeDetectionStrategy, Component, DOCUMENT, DestroyRef, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { installPressEffects } from './core/press-effects';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  templateUrl: './app.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  constructor() {
    // A e H: onda e forma premuta di tutti i pulsanti, con un solo ascoltatore (D-94)
    inject(DestroyRef).onDestroy(installPressEffects(inject(DOCUMENT)));
  }
}
