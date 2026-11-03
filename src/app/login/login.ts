import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Auth } from '../core/auth';
import { Icon } from '../shared/icon';

const MISSING_FIELDS_ERROR = 'Inserisci utente e password.';

function inputValue(event: Event): string {
  return event.target instanceof HTMLInputElement ? event.target.value : '';
}

/** Pagina di accesso (R-01): utente e password, errore in italiano, poi la Home. */
@Component({
  selector: 'app-login',
  imports: [Icon],
  templateUrl: './login.html',
  styleUrl: './login.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Login {
  private readonly auth = inject(Auth);
  private readonly router = inject(Router);

  // Niente @angular/forms: per due campi bastano i signal, e la password resta solo qui
  protected readonly username = signal('');
  protected readonly password = signal('');
  protected readonly error = signal<string | null>(null);
  protected readonly loading = signal(false);

  protected readonly inputValue = inputValue;

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.loading()) return;
    if (this.username() === '' || this.password() === '') {
      this.error.set(MISSING_FIELDS_ERROR);
      return;
    }
    this.error.set(null);
    this.loading.set(true);
    const result = await this.auth.login(this.username(), this.password());
    this.loading.set(false);
    if (result.ok) {
      await this.router.navigateByUrl('/');
      return;
    }
    // Dopo un errore si svuota la password e si lascia l'utente, così basta riscriverla
    this.password.set('');
    this.error.set(result.message);
  }
}
