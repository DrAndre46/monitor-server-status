import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DOCUMENT, DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { TimeoutError, timeout, type Subscription } from 'rxjs';
import type { StatusResponse } from '../../../shared/api-types';
import { readApiMessage } from './api-error';

const STATUS_URL = '/api/status';

/** Dati leggeri ogni 60 s, come il Web API Interval del server (D-07, R-04). */
export const POLL_INTERVAL_MS = 60_000;

/**
 * Oltre questo tempo la richiesta si annulla e conta come un errore (D-56). Senza, una richiesta che non
 * risponde mai terrebbe lo store «in corso» per sempre e il polling non ripartirebbe più.
 */
export const REQUEST_TIMEOUT_MS = 15_000;

// Il conto alla rovescia di «Aggiorna ora» scende di un secondo alla volta (D-55)
const TICK_MS = 1000;

const NETWORK_ERROR = 'Impossibile contattare il sito: controlla la connessione.';
const GENERIC_ERROR = 'Aggiornamento non riuscito: nuovo tentativo tra un minuto.';
const TIMEOUT_ERROR = 'Il sito non ha risposto in tempo: nuovo tentativo tra un minuto.';

/** Errore dell'ultimo aggiornamento. Ogni fallimento crea un oggetto nuovo, così il Toast ricompare (D-55). */
export interface StatusError {
  readonly message: string;
}

// TimeoutError = la richiesta si è annullata dopo 15 s (D-56). Status 0 = nessuna risposta: rete assente
// o sito non raggiungibile. Il resto ha il messaggio dell'API
function errorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return TIMEOUT_ERROR;
  if (error instanceof HttpErrorResponse && error.status === 0) return NETWORK_ERROR;
  return readApiMessage(error) ?? GENERIC_ERROR;
}

/**
 * Stato del server per tutte le pagine (R-04, R-05, 02-design.md §9.3): polling ogni 60 s solo con la
 * scheda visibile; se una richiesta fallisce resta l'ultimo dato, segnato come non aggiornato.
 * Non è `providedIn: 'root'`: lo fornisce la AppShell, così vive quanto la shell e il polling si
 * ferma dopo il logout (D-55). È come un service di AngularJS legato a un controller, ma con i signals.
 */
@Injectable()
export class StatusStore {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);

  private readonly current = signal<StatusResponse | null>(null);
  private readonly error = signal<StatusError | null>(null);
  private readonly pending = signal(false);
  // Ora della partenza dell'ultima richiesta, riuscita o no: da qui si contano i 60 s (D-55)
  private readonly lastRequestAt = signal<number | null>(null);
  // Orologio per il conto alla rovescia: un signal, così il template si aggiorna da solo ogni secondo.
  // Con la scheda nascosta si ferma (nessuno lo vede) e si rilegge al ritorno
  private readonly now = signal(Date.now());

  private pollTimer: ReturnType<typeof setTimeout> | undefined;
  private tickTimer: ReturnType<typeof setInterval> | undefined;
  private request: Subscription | undefined;

  /** Ultimo stato valido: resta anche dopo un errore (R-05). */
  readonly status = this.current.asReadonly();
  readonly lastError = this.error.asReadonly();
  readonly loading = this.pending.asReadonly();
  /** Vero se l'ultima richiesta è fallita: il dato mostrato è quello di prima (R-05). */
  readonly isStale = computed(() => this.error() !== null);
  /** Secondi prima che «Aggiorna ora» torni attivo; 0 = attivo (D-55, §6.2). */
  readonly cooldownSec = computed(() => {
    const last = this.lastRequestAt();
    if (last === null) return 0;
    return Math.max(0, Math.ceil((last + POLL_INTERVAL_MS - this.now()) / TICK_MS));
  });

  constructor() {
    const onVisibilityChange = (): void => this.onVisibilityChange();
    this.document.addEventListener('visibilitychange', onVisibilityChange);
    inject(DestroyRef).onDestroy(() => {
      this.document.removeEventListener('visibilitychange', onVisibilityChange);
      this.stopTimers();
      // Annulla la richiesta in corso: la sua risposta non serve più a nessuno
      this.request?.unsubscribe();
    });
    this.onVisibilityChange();
  }

  /** «Aggiorna ora»: chiede subito lo stato, ma non prima di 60 s dall'ultima richiesta (D-55). */
  refresh(): void {
    if (this.pending() || !this.intervalElapsed()) return;
    this.load();
  }

  // Scheda nascosta: nessuna richiesta e nessun timer (R-04). Scheda visibile: si riparte
  private onVisibilityChange(): void {
    if (!this.isVisible()) {
      this.stopTimers();
      return;
    }
    this.startTicker();
    if (this.pending()) return;
    if (this.intervalElapsed()) this.load();
    else this.schedulePoll();
  }

  private load(): void {
    this.clearPoll();
    this.pending.set(true);
    const startedAt = Date.now();
    this.lastRequestAt.set(startedAt);
    this.now.set(startedAt);
    // Il ticker riparte dalla richiesta, così il conto alla rovescia scende a secondi pieni
    if (this.isVisible()) this.restartTicker();
    this.request = this.http
      .get<StatusResponse>(STATUS_URL)
      .pipe(timeout(REQUEST_TIMEOUT_MS))
      .subscribe({
        next: (status) => {
          this.current.set(status);
          this.error.set(null);
          this.finish();
        },
        error: (error: unknown) => {
          this.fail(error);
          this.finish();
        },
      });
  }

  private fail(error: unknown): void {
    // Il 401 lo gestisce l'interceptor, che riporta al login: qui non serve nessun avviso (R-02)
    if (error instanceof HttpErrorResponse && error.status === 401) return;
    this.error.set({ message: errorMessage(error) });
  }

  private finish(): void {
    this.pending.set(false);
    this.request = undefined;
    this.schedulePoll();
  }

  // La prossima richiesta parte 60 s dopo l'ultima, solo se la scheda è ancora visibile
  private schedulePoll(): void {
    this.clearPoll();
    const last = this.lastRequestAt();
    if (!this.isVisible() || this.pending() || last === null) return;
    const delay = Math.max(0, last + POLL_INTERVAL_MS - Date.now());
    this.pollTimer = setTimeout(() => this.load(), delay);
  }

  private intervalElapsed(): boolean {
    const last = this.lastRequestAt();
    return last === null || Date.now() - last >= POLL_INTERVAL_MS;
  }

  private isVisible(): boolean {
    return this.document.visibilityState === 'visible';
  }

  private startTicker(): void {
    this.now.set(Date.now());
    this.tickTimer ??= setInterval(() => this.now.set(Date.now()), TICK_MS);
  }

  private restartTicker(): void {
    clearInterval(this.tickTimer);
    this.tickTimer = undefined;
    this.startTicker();
  }

  private clearPoll(): void {
    clearTimeout(this.pollTimer);
    this.pollTimer = undefined;
  }

  private stopTimers(): void {
    this.clearPoll();
    clearInterval(this.tickTimer);
    this.tickTimer = undefined;
  }
}
