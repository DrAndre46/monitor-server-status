import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { TimeoutError, timeout, type Subscription } from 'rxjs';
import type { ApiError, ServerState, StartSettings } from '../../../shared/api-types';
import type { ServerCommand } from '../../../shared/commands';
import { readApiMessage } from './auth';

/** I tre comandi dal sito: Ferma e Riavvia (T-49), Avvia (T-50). */
export type DialogCommand = ServerCommand;

/** Le quattro schermate del dialogo: conferma, invio, fatto, errore (D-111, 02-design.md §6.5). */
export type CommandPhase = 'confirm' | 'sending' | 'done' | 'failed';

/**
 * Solo per Avvia, nella conferma: le impostazioni lette ora dalla pagina GIANTS (D-115). Finché non sono lette
 * il comando non si può dare: il server le rilegge comunque, ma il dialogo deve mostrare cosa parte.
 */
export type StartSettingsState =
  | { readonly phase: 'loading' }
  | { readonly phase: 'loaded'; readonly value: StartSettings }
  | { readonly phase: 'error'; readonly message: string };

export interface CommandDialogState {
  readonly command: DialogCommand;
  readonly phase: CommandPhase;
  /** Solo per Avvia: le impostazioni da mostrare nella conferma; null per gli altri comandi e dopo la conferma. */
  readonly settings: StartSettingsState | null;
  /** Solo in `failed`: il testo dell'errore, in italiano e senza dati sensibili (P-04). */
  readonly message: string | null;
  /** Solo in `failed`: vero se si sa che il comando non è partito, così lo si può dire senza dubbi (P-09). */
  readonly notSent: boolean;
}

const COMMAND_URLS: Readonly<Record<DialogCommand, string>> = {
  start: '/api/server/start',
  stop: '/api/server/stop',
  restart: '/api/server/restart',
};

const START_SETTINGS_URL = '/api/server/start-settings';

/** Attesa fra due comandi, come il cooldown del server (D-112). */
export const COMMAND_COOLDOWN_SEC = 60;

/**
 * Oltre questo tempo la richiesta si annulla. Di solito il server impiega 5-15 s: feed, login, pagina GIANTS,
 * comando e, dopo Ferma o Avvia, le letture della pagina per verificare l'esito, che aspettano fino a 11 s
 * (D-117). 45 s lasciano il margine per un GIANTS lento senza dire «non ha risposto» prima della risposta vera.
 */
export const COMMAND_TIMEOUT_MS = 45_000;

/**
 * Dopo un comando riuscito i pulsanti restano spenti finché lo stato non cambia, al massimo per tanto: il
 * dato mostrato può essere ancora quello di prima (polling ogni 60 s e feed rigenerato ogni 60 s, D-55), e
 * senza questa attesa lo stesso comando si potrebbe dare due volte (D-114).
 */
export const COMMAND_HOLD_MS = 180_000;

const TICK_MS = 1000;

const NETWORK_ERROR =
  'Impossibile contattare il sito: controlla la connessione. Non so se il comando è arrivato: guarda lo stato prima di riprovare.';
const CLIENT_TIMEOUT_ERROR =
  'Il sito non ha risposto in tempo: il comando potrebbe essere partito lo stesso. Controlla lo stato prima di riprovare.';
const GENERIC_ERROR = 'Comando non riuscito: controlla lo stato prima di riprovare.';

// Leggere le impostazioni non cambia nulla sul server: in questi errori nessun comando è partito, sempre
const SETTINGS_NETWORK_ERROR = 'Impossibile contattare il sito: controlla la connessione.';
const SETTINGS_TIMEOUT_ERROR = 'Il sito non ha risposto in tempo mentre leggeva le impostazioni.';
const SETTINGS_GENERIC_ERROR =
  'Non sono riuscito a leggere le impostazioni dalla pagina del server.';

// Errori dopo i quali si sa che il comando non è stato inviato a GIANTS: il server li dà prima di contattarlo
// o perché il pannello ha rifiutato l'accesso. Per gli altri non si afferma nulla
const NOT_SENT: ReadonlySet<string> = new Set<ApiError['error']>([
  'FORBIDDEN_ORIGIN',
  'COMMANDS_DISABLED',
  'COOLDOWN',
  'STATE_CONFLICT',
  'FEED_UNAVAILABLE',
  'GIANTS_LOGIN_FAILED',
]);

// Il server apre l'attesa di 60 s solo quando arriva a GIANTS: con questi errori non c'è stato alcun accesso
const NO_WAIT: ReadonlySet<string> = new Set<ApiError['error']>([
  'FORBIDDEN_ORIGIN',
  'COMMANDS_DISABLED',
  'STATE_CONFLICT',
  'FEED_UNAVAILABLE',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Codice e attesa dell'errore dell'API (`{ error, message, retryAfterSec }`), se la risposta ha quella forma. */
function readApiError(error: unknown): { code: string; retryAfterSec: number | null } | null {
  if (!(error instanceof HttpErrorResponse) || !isRecord(error.error)) return null;
  const { error: code, retryAfterSec } = error.error;
  if (typeof code !== 'string') return null;
  return {
    code,
    retryAfterSec:
      typeof retryAfterSec === 'number' && Number.isFinite(retryAfterSec) ? retryAfterSec : null,
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return CLIENT_TIMEOUT_ERROR;
  if (error instanceof HttpErrorResponse && error.status === 0) return NETWORK_ERROR;
  return readApiMessage(error) ?? GENERIC_ERROR;
}

function settingsErrorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return SETTINGS_TIMEOUT_ERROR;
  if (error instanceof HttpErrorResponse && error.status === 0) return SETTINGS_NETWORK_ERROR;
  return readApiMessage(error) ?? SETTINGS_GENERIC_ERROR;
}

/** Il comando appena inviato, finché si aspetta che lo stato cambi (D-114, D-115). */
export interface PendingCommand {
  readonly command: DialogCommand;
  /** Secondi passati dall'invio, per «Avvio richiesto 0:40 fa». */
  readonly elapsedSec: number;
}

/**
 * Comandi Avvia, Ferma e Riavvia (R-44, D-111, D-112, D-115, 02-design.md §6.5): tiene il dialogo di conferma,
 * le impostazioni di Avvia, la richiesta in corso e il conto alla rovescia dei 60 s. Come lo StatusStore lo fornisce la AppShell, così
 * un dialogo aperto non sopravvive al logout. Non rilegge lo stato dopo un comando: lo fa già il polling
 * ogni 60 s (D-55), e il feed GIANTS si rigenera con lo stesso passo. Per questo, dopo un comando riuscito,
 * tiene i pulsanti spenti finché lo stato (che gli arriva da `observeState`) non cambia (D-114).
 */
@Injectable()
export class CommandStore {
  private readonly http = inject(HttpClient);

  private readonly current = signal<CommandDialogState | null>(null);
  // Fine dell'attesa, in millisecondi; l'orologio è un signal così il template scende da solo ogni secondo
  private readonly cooldownUntil = signal<number | null>(null);
  private readonly now = signal(Date.now());
  // Dopo un comando riuscito: quale, lo stato in cui è partito, da quando e fino a quando si aspetta che cambi
  private readonly hold = signal<{
    command: DialogCommand;
    from: ServerState;
    since: number;
    until: number;
  } | null>(null);
  // Ultimo stato del server visto dai pulsanti: il comando parte da quello
  private lastState: ServerState | null = null;

  private tickTimer: ReturnType<typeof setInterval> | undefined;
  private request: Subscription | undefined;
  private settingsRequest: Subscription | undefined;

  /** Il dialogo aperto; null = chiuso. */
  readonly dialog = this.current.asReadonly();
  /** Vero dall'invio alla risposta. */
  readonly sending = computed(() => this.current()?.phase === 'sending');
  /** Secondi prima che i pulsanti tornino attivi; 0 = attivi (D-112). */
  readonly cooldownSec = computed(() => {
    const until = this.cooldownUntil();
    if (until === null) return 0;
    return Math.max(0, Math.ceil((until - this.now()) / TICK_MS));
  });
  /** Vero dopo un comando riuscito, finché lo stato non cambia o passano 3 minuti (D-114). */
  readonly holding = computed(() => {
    const hold = this.hold();
    return hold !== null && this.now() < hold.until;
  });

  /** Il comando inviato e da quanto, finché i pulsanti restano spenti in attesa dello stato nuovo (D-115). */
  readonly pending = computed<PendingCommand | null>(() => {
    const hold = this.hold();
    if (hold === null || this.now() >= hold.until) return null;
    return {
      command: hold.command,
      elapsedSec: Math.max(0, Math.floor((this.now() - hold.since) / TICK_MS)),
    };
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.stopTick();
      // La risposta di una richiesta in corso non serve più a nessuno
      this.request?.unsubscribe();
      this.settingsRequest?.unsubscribe();
    });
  }

  /**
   * Lo stato del server mostrato nella pagina: i pulsanti lo comunicano a ogni aggiornamento. Se cambia
   * rispetto a quello in cui è partito l'ultimo comando riuscito, l'attesa finisce (D-114).
   */
  observeState(state: ServerState): void {
    this.lastState = state;
    const hold = this.hold();
    if (hold !== null && state !== hold.from) this.hold.set(null);
  }

  /**
   * Apre la conferma. Non fa nulla con un dialogo già aperto, durante l'attesa o dopo un comando riuscito.
   * Per Avvia legge subito le impostazioni dalla pagina GIANTS, da mostrare nel dialogo (D-115).
   */
  ask(command: DialogCommand): void {
    if (this.current() !== null || this.cooldownSec() > 0 || this.holding()) return;
    const settings: StartSettingsState | null = command === 'start' ? { phase: 'loading' } : null;
    this.current.set({ command, phase: 'confirm', settings, message: null, notSent: false });
    if (command === 'start') this.loadStartSettings();
  }

  /**
   * «Avvia la partita» / «Ferma la partita» / «Riavvia la partita»: invia il comando. Un solo invio alla volta.
   * Avvia parte solo con le impostazioni lette, le stesse che l'utente ha davanti.
   */
  confirm(): void {
    const dialog = this.current();
    if (dialog?.phase !== 'confirm') return;
    if (dialog.settings !== null && dialog.settings.phase !== 'loaded') return;
    const { command } = dialog;
    // Lo stato in cui parte il comando, quello che l'utente aveva davanti
    const from = this.lastState;
    this.current.set({ ...dialog, phase: 'sending', settings: null });
    // L'attesa parte dal clic: il server la rinnova a ogni accesso a GIANTS, anche se fallisce (D-81)
    this.startCooldown(Date.now() + COMMAND_COOLDOWN_SEC * TICK_MS);
    this.request = this.http
      .post<null>(COMMAND_URLS[command], null)
      .pipe(timeout(COMMAND_TIMEOUT_MS))
      .subscribe({
        next: () => {
          if (from !== null) this.startHold(command, from);
          this.finish({ command, phase: 'done', settings: null, message: null, notSent: false });
        },
        error: (error: unknown) => this.fail(command, error),
      });
  }

  /** Chiude il dialogo, ma non durante l'invio: la risposta non si può perdere. */
  dismiss(): void {
    if (this.sending()) return;
    // Le impostazioni di Avvia ancora in lettura non servono più
    this.settingsRequest?.unsubscribe();
    this.settingsRequest = undefined;
    this.current.set(null);
  }

  private loadStartSettings(): void {
    this.settingsRequest?.unsubscribe();
    this.settingsRequest = this.http
      .get<StartSettings>(START_SETTINGS_URL)
      .pipe(timeout(COMMAND_TIMEOUT_MS))
      .subscribe({
        next: (value) => this.setSettings({ phase: 'loaded', value }),
        error: (error: unknown) => {
          // Il 401 lo gestisce l'interceptor, che riporta al login (R-02)
          if (error instanceof HttpErrorResponse && error.status === 401) {
            this.settingsRequest = undefined;
            this.current.set(null);
            return;
          }
          this.setSettings({ phase: 'error', message: settingsErrorMessage(error) });
        },
      });
  }

  private setSettings(settings: StartSettingsState): void {
    this.settingsRequest = undefined;
    const dialog = this.current();
    if (dialog?.phase !== 'confirm' || dialog.command !== 'start') return;
    this.current.set({ ...dialog, settings });
  }

  private fail(command: DialogCommand, error: unknown): void {
    // Il 401 lo gestisce l'interceptor, che riporta al login: qui non serve nessun avviso (R-02)
    if (error instanceof HttpErrorResponse && error.status === 401) {
      this.finish(null);
      return;
    }
    const api = readApiError(error);
    if (api !== null && NO_WAIT.has(api.code)) this.cooldownUntil.set(null);
    // Attesa già in corso per questo browser (pagina ricaricata): si riparte dal tempo del server
    if (api?.code === 'COOLDOWN' && api.retryAfterSec !== null) {
      this.startCooldown(Date.now() + api.retryAfterSec * TICK_MS);
    }
    this.finish({
      command,
      phase: 'failed',
      settings: null,
      message: errorMessage(error),
      notSent: api !== null && NOT_SENT.has(api.code),
    });
  }

  private finish(state: CommandDialogState | null): void {
    this.request = undefined;
    this.current.set(state);
  }

  private startCooldown(until: number): void {
    this.cooldownUntil.set(until);
    this.startTick();
  }

  private startHold(command: DialogCommand, from: ServerState): void {
    const since = Date.now();
    this.hold.set({ command, from, since, until: since + COMMAND_HOLD_MS });
    this.startTick();
  }

  // L'orologio gira finché c'è un'attesa da mostrare, di 60 s o di 3 minuti
  private startTick(): void {
    this.now.set(Date.now());
    this.tickTimer ??= setInterval(() => this.onTick(), TICK_MS);
  }

  private onTick(): void {
    this.now.set(Date.now());
    if (this.cooldownSec() > 0 || this.holding()) return;
    this.hold.set(null);
    this.stopTick();
  }

  private stopTick(): void {
    clearInterval(this.tickTimer);
    this.tickTimer = undefined;
  }
}
