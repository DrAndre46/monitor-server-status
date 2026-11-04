import { ChangeDetectionStrategy, Component, effect, input, linkedSignal } from '@angular/core';
import { Icon } from './icon';

/** Durata dell'avviso prima che si chiuda da solo (D-55). */
export const TOAST_DURATION_MS = 8000;

/** Contenuto dell'avviso: un oggetto nuovo lo fa ricomparire, anche con lo stesso testo. */
export interface ToastNotice {
  readonly message: string;
}

/** Avviso temporaneo, per esempio un aggiornamento non riuscito (R-05, 02-design.md §9.2). */
@Component({
  selector: 'app-toast',
  imports: [Icon],
  templateUrl: './toast.html',
  styleUrl: './toast.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  // La regione role="status" resta sempre nella pagina: così lo screen reader legge l'avviso
  // quando compare. Se nascesse insieme all'avviso, potrebbe non leggerlo
  host: { role: 'status' },
})
export class Toast {
  readonly notice = input<ToastNotice | null>(null);

  // linkedSignal: segue `notice`, ma si può anche svuotare da qui (✕ o fine degli 8 s)
  protected readonly shown = linkedSignal(() => this.notice());

  constructor() {
    // Ogni avviso mostrato ha i suoi 8 s; se ne arriva un altro prima, il conto riparte
    effect((onCleanup) => {
      if (this.shown() === null) return;
      const timer = setTimeout(() => this.shown.set(null), TOAST_DURATION_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  protected close(): void {
    this.shown.set(null);
  }
}
