import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  DestroyRef,
  ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TimeoutError, timeout, type Subscription } from 'rxjs';
import type { ModsResponse } from '../../../shared/api-types';
import { AnalysisStore } from '../core/analysis-store';
import { readApiMessage } from '../core/auth';
import { prefersReducedMotion } from '../core/motion';
import { formatTime } from '../shared/format';
import { Panel } from '../shared/panel';
import { ModConflicts } from './mod-conflicts';
import { ModDiscarded } from './mod-discarded';
import { ModIssues } from './mod-issues';
import { ModTable, NO_ANALYSIS } from './mod-table';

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
 * Pagina Mod (R-30…R-33, 02-design.md §9.1): in cima la tabella delle mod con ricerca e stato, sotto le liste
 * dell'ultima analisi del log (mod con problemi, possibili conflitti, mod non aggiunte), raggiungibili con un
 * pulsante (D-96). Senza analisi un avviso sopra la tabella rimanda alla Home.
 * Chiede `/api/mods` una volta all'apertura, solo con la scheda visibile, senza polling: le mod cambiano
 * solo al riavvio del server (D-77, R-04). Le liste leggono l'analisi dallo store e non fanno richieste (D-82).
 */
@Component({
  selector: 'app-mods',
  imports: [ModConflicts, ModDiscarded, ModIssues, ModTable, Panel, RouterLink],
  templateUrl: './mods.html',
  styleUrl: './mods.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Mods {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);

  protected readonly mods = signal<ModsResponse | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly loading = signal(false);
  // Ultima analisi del log, fatta dalla Home (T-23): problemi, conflitti, non caricate e scartate vengono da lì (D-77)
  protected readonly analysis = inject(AnalysisStore).analysis;
  protected readonly noAnalysis = NO_ANALYSIS;

  /** «Analisi del log delle 21:08 · log_….txt»: l'ora dell'ultimo dato è sempre in vista (R-05, P-09). */
  protected readonly analyzedLabel = computed(() => {
    const analysis = this.analysis();
    if (analysis === null) return null;
    const time = formatTime(analysis.analyzedAt);
    return `Analisi del log${time === null ? '' : ` delle ${time}`} · ${analysis.file.name}`;
  });

  private readonly results = viewChild<ElementRef<HTMLElement>>('results');
  private readonly jump = viewChild<ElementRef<HTMLButtonElement>>('jump');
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

  /** Salta alle liste dell'analisi, sotto la tabella, e ci porta il focus (D-96). */
  protected goToResults(): void {
    const results = this.results()?.nativeElement;
    if (!results) return;
    results.scrollIntoView({ behavior: this.scrollBehavior(), block: 'start' });
    results.focus({ preventScroll: true });
  }

  /** Torna in cima, alla ricerca; il focus va sul pulsante di partenza e non apre la tastiera del telefono. */
  protected backToTop(): void {
    this.document.defaultView?.scrollTo({ top: 0, behavior: this.scrollBehavior() });
    this.jump()?.nativeElement.focus({ preventScroll: true });
  }

  // Scorrimento morbido, tranne quando il sistema chiede meno movimento
  private scrollBehavior(): ScrollBehavior {
    return prefersReducedMotion(this.document.defaultView) ? 'auto' : 'smooth';
  }

  private isVisible(): boolean {
    return this.document.visibilityState === 'visible';
  }
}
