import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { TimeoutError, timeout, type Subscription } from 'rxjs';
import type { ModsResponse } from '../../../shared/api-types';
import { AnalysisStore } from '../core/analysis-store';
import { readApiMessage } from '../core/auth';
import { ModTable } from './mod-table';

const MODS_URL = '/api/mods';

/** Come per lo stato (D-56): oltre questo tempo la richiesta si annulla e conta come un errore. */
export const MODS_TIMEOUT_MS = 15_000;

const NETWORK_ERROR = 'Impossibile contattare il sito: controlla la connessione.';
const TIMEOUT_ERROR = 'Il sito non ha risposto in tempo.';
const GENERIC_ERROR = 'Elenco delle mod non disponibile.';

// TimeoutError = annullata dopo 15 s; status 0 = nessuna risposta. Il resto ha il messaggio dell'API
function errorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return TIMEOUT_ERROR;
  if (error instanceof HttpErrorResponse && error.status === 0) return NETWORK_ERROR;
  return readApiMessage(error) ?? GENERIC_ERROR;
}

/**
 * Pagina Mod (R-30, 02-design.md §9.1): per ora solo la tabella (con l'analisi del log, se c'è); problemi, scartate e conflitti arrivano con T-27.
 * Chiede `/api/mods` una volta all'apertura, solo con la scheda visibile, senza polling: le mod cambiano
 * solo al riavvio del server (D-77, R-04).
 */
@Component({
  selector: 'app-mods',
  imports: [ModTable],
  templateUrl: './mods.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Mods {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);

  protected readonly mods = signal<ModsResponse | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly loading = signal(false);
  // Ultima analisi del log, fatta dalla Home (T-23): le mod non caricate e scartate vengono da lì (D-77)
  protected readonly analysis = inject(AnalysisStore).analysis;

  private request: Subscription | undefined;

  constructor() {
    // Pagina aperta in una scheda nascosta: si aspetta che torni visibile (R-04)
    const onVisibilityChange = (): void => {
      if (!this.isVisible()) return;
      this.document.removeEventListener('visibilitychange', onVisibilityChange);
      this.load();
    };
    inject(DestroyRef).onDestroy(() => {
      this.document.removeEventListener('visibilitychange', onVisibilityChange);
      // Uscendo dalla pagina la risposta non serve più a nessuno
      this.request?.unsubscribe();
    });
    if (this.isVisible()) this.load();
    else this.document.addEventListener('visibilitychange', onVisibilityChange);
  }

  /** Prima lettura e «Riprova». L'errore precedente resta finché una lettura non riesce. */
  protected load(): void {
    if (this.loading()) return;
    this.loading.set(true);
    this.request = this.http
      .get<ModsResponse>(MODS_URL)
      .pipe(timeout(MODS_TIMEOUT_MS))
      .subscribe({
        next: (mods) => {
          this.mods.set(mods);
          this.error.set(null);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          // Il 401 lo gestisce l'interceptor, che riporta al login (R-02)
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set(errorMessage(error));
          }
          this.loading.set(false);
        },
      });
  }

  private isVisible(): boolean {
    return this.document.visibilityState === 'visible';
  }
}
