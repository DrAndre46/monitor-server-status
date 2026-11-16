import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Auth } from '../core/auth';
import { StatusStore } from '../core/status-store';
import { FreshnessBadge } from '../shared/freshness-badge';
import { Icon } from '../shared/icon';
import { Toast } from '../shared/toast';

/**
 * Barra in alto: titolo della pagina, ora dell'ultimo controllo, "Aggiorna ora", "Esci" e, sui
 * telefoni, il pulsante del menu (R-03, R-05, D-30). Mostra anche gli avvisi del Toast.
 */
@Component({
  selector: 'app-topbar',
  imports: [Icon, FreshnessBadge, Toast],
  templateUrl: './topbar.html',
  styleUrl: './topbar.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Topbar {
  private readonly auth = inject(Auth);
  protected readonly store = inject(StatusStore);

  readonly heading = input.required<string>();
  /** Emesso dal pulsante ☰: il menu mobile vive nella shell, che lo apre. */
  readonly menuOpen = output();

  protected readonly loggingOut = signal(false);
  protected readonly logoutFailed = signal(false);

  protected readonly checkedAt = computed(() => this.store.status()?.checkedAt ?? null);
  // Spento durante la richiesta e per i 60 s successivi (D-55, §6.2). Con `aria-disabled` e non `disabled`, così il
  // focus resta sul pulsante (D-89); un clic mentre è spento lo ignora lo store (`refresh`)
  protected readonly refreshDisabled = computed(
    () => this.store.loading() || this.store.cooldownSec() > 0,
  );
  // Il pulsante mostra solo ⟳ e i secondi: il nome per gli screen reader dice anche quando torna attivo
  protected readonly refreshLabel = computed(() => {
    const seconds = this.store.cooldownSec();
    return seconds > 0 ? `Aggiorna ora: disponibile tra ${seconds} s` : 'Aggiorna ora';
  });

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
