import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DOCUMENT, DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { TimeoutError, timeout, type Subscription } from 'rxjs';
import type { ApiError, LogAnalysis } from '../../../shared/api-types';
import { readApiMessage } from './auth';

const ANALYZE_URL = '/api/log/analyze';

/** Chiave di `sessionStorage` con l'ultima analisi: evita di rifarla ricaricando la pagina (§7, R-14). */
export const ANALYSIS_STORAGE_KEY = 'fs25.logAnalysis';

/** Attesa minima fra due analisi, come il cooldown del server (D-07, R-40). */
export const ANALYSIS_COOLDOWN_SEC = 60;

/**
 * Oltre questo tempo la richiesta si annulla e conta come un errore. Il server può impiegare fino a circa
 * 16 s fra login e pagina dei log (timeout di 8 s per ciascuna, §6.4): 30 s lascia un margine (D-82).
 */
export const ANALYSIS_TIMEOUT_MS = 30_000;

const TICK_MS = 1000;

// Testi fissi per codice (D-82): dicono se il problema è del pannello GIANTS e non del sito (R-40)
const NETWORK_ERROR = 'Impossibile contattare il sito: controlla la connessione.';
const CLIENT_TIMEOUT_ERROR = 'L’analisi sta impiegando troppo tempo: riprova tra poco.';
const GENERIC_ERROR = 'Analisi non riuscita: riprova tra poco.';
const ERROR_BY_CODE: Partial<Record<ApiError['error'], string>> = {
  GIANTS_LOGIN_FAILED:
    'Il pannello del server GIANTS ha rifiutato l’accesso. Il sito funziona: riprova tra poco e, se succede ancora, controlla utente e password dell’account admin.',
  LOG_UNAVAILABLE:
    'Il log del server non è raggiungibile in questo momento. Il sito funziona: riprova tra poco.',
  TIMEOUT: 'Il server non ha risposto in tempo. Riprova tra poco.',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isNumberRecord(value: unknown, keys: readonly string[]): boolean {
  return isRecord(value) && keys.every((key) => Number.isFinite(value[key]));
}

// Controllo dei soli campi che il pannello legge: un dato salvato da una versione diversa del sito, o
// rovinato, non deve far cadere la Home ma solo sparire (sessionStorage non è fidato come l'API)
function isLogAnalysis(value: unknown): value is LogAnalysis {
  if (!isRecord(value)) return false;
  const { file, session, mods } = value;
  return (
    typeof value['analyzedAt'] === 'string' &&
    isRecord(file) &&
    typeof file['name'] === 'string' &&
    Number.isFinite(file['sizeBytes']) &&
    isRecord(session) &&
    isNumberRecord(value['totals'], ['alto', 'medio', 'basso', 'unclassified']) &&
    isRecord(mods) &&
    Array.isArray(mods['reports']) &&
    Array.isArray(value['groups']) &&
    // Un'analisi salvata prima di T-26 non ha questo campo: sparisce, come ogni dato di un'altra versione
    typeof value['savegameRead'] === 'boolean'
  );
}

/** Codice e attesa dell'errore dell'API (`{ error, message, retryAfterSec }`), se la risposta ha quella forma. */
function readApiError(error: unknown): (Pick<ApiError, 'retryAfterSec'> & { code: string }) | null {
  if (!(error instanceof HttpErrorResponse) || !isRecord(error.error)) return null;
  const { error: code, retryAfterSec } = error.error;
  if (typeof code !== 'string') return null;
  return {
    code,
    ...(typeof retryAfterSec === 'number' && Number.isFinite(retryAfterSec)
      ? { retryAfterSec }
      : {}),
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return CLIENT_TIMEOUT_ERROR;
  if (error instanceof HttpErrorResponse && error.status === 0) return NETWORK_ERROR;
  const code = readApiError(error)?.code;
  const known = code === undefined ? undefined : ERROR_BY_CODE[code as ApiError['error']];
  return known ?? readApiMessage(error) ?? GENERIC_ERROR;
}

/**
 * Analisi del log per tutte le pagine (R-14, R-40, 02-design.md §9.3): tiene l'ultima `LogAnalysis`, il
 * conto alla rovescia di 60 s e lo stato della richiesta, e salva l'analisi in `sessionStorage`.
 * Come lo StatusStore, lo fornisce la AppShell: quando la shell si chiude (logout o 401) l'analisi salvata
 * si cancella, perché gli esempi sono testo grezzo del log (D-82). Ricaricando la pagina resta.
 */
@Injectable()
export class AnalysisStore {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);

  private readonly current = signal<LogAnalysis | null>(this.restore());
  private readonly failure = signal<string | null>(null);
  private readonly pending = signal(false);
  // Fine dell'attesa, in millisecondi; l'orologio è un signal così il template scende da solo ogni secondo
  private readonly cooldownUntil = signal<number | null>(null);
  private readonly now = signal(Date.now());

  private tickTimer: ReturnType<typeof setInterval> | undefined;
  private request: Subscription | undefined;

  /** Ultima analisi riuscita: resta anche dopo un errore (R-40). */
  readonly analysis = this.current.asReadonly();
  /** Messaggio dell'ultimo tentativo fallito, in italiano; null se l'ultimo è riuscito o non c'è stato. */
  readonly error = this.failure.asReadonly();
  readonly loading = this.pending.asReadonly();
  /** Secondi prima che «Analizza log» torni attivo; 0 = attivo (D-07). */
  readonly cooldownSec = computed(() => {
    const until = this.cooldownUntil();
    if (until === null) return 0;
    return Math.max(0, Math.ceil((until - this.now()) / TICK_MS));
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.stopTick();
      // La risposta di una richiesta in corso non serve più a nessuno
      this.request?.unsubscribe();
      this.forget();
    });
  }

  /** «Analizza log»: non parte durante una richiesta né prima della fine dell'attesa. */
  analyze(): void {
    if (this.pending() || this.cooldownSec() > 0) return;
    this.pending.set(true);
    this.failure.set(null);
    // L'attesa parte dal clic (R-40): il server la rinnova a ogni accesso a GIANTS, anche se fallisce (D-81)
    this.startCooldown(Date.now() + ANALYSIS_COOLDOWN_SEC * TICK_MS);
    this.request = this.http
      .post<LogAnalysis>(ANALYZE_URL, null)
      .pipe(timeout(ANALYSIS_TIMEOUT_MS))
      .subscribe({
        next: (analysis) => {
          this.current.set(analysis);
          this.save(analysis);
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
    const api = readApiError(error);
    if (api?.code === 'COOLDOWN') {
      // Cooldown già in corso per questo browser (es. pagina ricaricata): si riparte dal tempo del server,
      // senza un errore, perché non è un guasto
      if (api.retryAfterSec !== undefined) {
        this.startCooldown(Date.now() + api.retryAfterSec * TICK_MS);
      }
      return;
    }
    this.failure.set(errorMessage(error));
  }

  private finish(): void {
    this.pending.set(false);
    this.request = undefined;
  }

  private startCooldown(until: number): void {
    this.cooldownUntil.set(until);
    this.now.set(Date.now());
    this.tickTimer ??= setInterval(() => this.onTick(), TICK_MS);
  }

  private onTick(): void {
    this.now.set(Date.now());
    if (this.cooldownSec() === 0) this.stopTick();
  }

  private stopTick(): void {
    clearInterval(this.tickTimer);
    this.tickTimer = undefined;
  }

  // sessionStorage può mancare o lanciare (scheda privata, dati del sito bloccati, spazio finito):
  // in quel caso l'analisi resta solo in memoria e il sito funziona lo stesso
  private storage(): Storage | null {
    try {
      return this.document.defaultView?.sessionStorage ?? null;
    } catch {
      return null;
    }
  }

  private restore(): LogAnalysis | null {
    try {
      const text = this.storage()?.getItem(ANALYSIS_STORAGE_KEY) ?? null;
      if (text === null) return null;
      const value: unknown = JSON.parse(text);
      if (isLogAnalysis(value)) return value;
      this.forget();
    } catch {
      this.forget();
    }
    return null;
  }

  private save(analysis: LogAnalysis): void {
    try {
      this.storage()?.setItem(ANALYSIS_STORAGE_KEY, JSON.stringify(analysis));
    } catch {
      // Memoria piena o storage bloccato: vale quella in memoria
    }
  }

  private forget(): void {
    try {
      this.storage()?.removeItem(ANALYSIS_STORAGE_KEY);
    } catch {
      // Niente da cancellare
    }
  }
}
