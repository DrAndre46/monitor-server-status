import { ChangeDetectionStrategy, Component, inject, input, output, signal } from '@angular/core';
import { Auth } from '../core/auth';
import { Icon } from '../shared/icon';

/** Barra in alto: titolo della pagina, "Esci" e, sui telefoni, il pulsante del menu (R-03, D-30). */
@Component({
  selector: 'app-topbar',
  imports: [Icon],
  templateUrl: './topbar.html',
  styleUrl: './topbar.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Topbar {
  private readonly auth = inject(Auth);

  readonly heading = input.required<string>();
  /** Emesso dal pulsante ☰: il menu mobile vive nella shell, che lo apre. */
  readonly menuOpen = output();

  protected readonly loggingOut = signal(false);
  protected readonly logoutFailed = signal(false);

  protected async logout(): Promise<void> {
    if (this.loggingOut()) return;
    this.loggingOut.set(true);
    this.logoutFailed.set(false);
    try {
      await this.auth.logout();
    } catch {
      // Auth non finge l'uscita se il server non risponde: si resta qui e lo si dice (D-50, R-05)
      this.logoutFailed.set(true);
    } finally {
      this.loggingOut.set(false);
    }
  }
}
