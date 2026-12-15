import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { TimeoutError, timeout, type Subscription } from 'rxjs';
import type {
  ApiError,
  InstalledMod,
  InstalledModsResponse,
  ModsActionResponse,
} from '../../../shared/api-types';
import { MAX_MODS_PER_ACTION, type ModAction } from '../../../shared/commands';
import { readApiMessage } from './auth';

/** Le tre azioni sulle mod dal sito (R-45, D-109). */
export type ManageAction = ModAction;

/** Le quattro schermate del dialogo, come per i comandi del server: conferma, invio, fatto, errore. */
export type ManagePhase = 'confirm' | 'sending' | 'done' | 'failed';

/** L'elenco delle mod del server, letto da GIANTS; `savegame` è null se il salvataggio non si è letto (P-09). */
export interface InstalledList {
  readonly mods: readonly InstalledMod[];
  /** Nomi tecnici (senza `.zip`) delle mod che il salvataggio richiede. */
  readonly savegame: ReadonlySet<string> | null;
  /** Quando GIANTS ha dato l'elenco: ISO 8601. */
  readonly checkedAt: string;
}

export interface ManageDialogState {
  readonly action: ManageAction;
  readonly phase: ManagePhase;
  /** Le mod dell'azione, come stavano nell'elenco quando si è aperto il dialogo. */
  readonly mods: readonly InstalledMod[];
  /** Tra queste, quelle che il salvataggio richiede; vuoto se il salvataggio non si è letto. */
  readonly inSavegame: readonly InstalledMod[];
  /** Falso se il salvataggio non si è letto: allora il dialogo non può dire quali mod usa (P-09). */
  readonly savegameKnown: boolean;
  /** Solo in `failed`: il testo dell'errore, in italiano e senza dati sensibili (P-04). */
  readonly message: string | null;
  /** Solo in `failed`: vero se si sa che nessuna modifica è partita (P-09). */
  readonly notSent: boolean;
}

const INSTALLED_URL = '/api/mods/installed';
const ACTION_URLS: Readonly<Record<ManageAction, string>> = {
  activate: '/api/mods/activate',
  deactivate: '/api/mods/deactivate',
  delete: '/api/mods/delete',
};

/** Attesa fra due azioni sulle mod, come il cooldown del server (D-109, D-119). */
export const MOD_COOLDOWN_SEC = 60;

/**
 * Oltre questo tempo l'elenco si annulla. La pagina Mod di GIANTS pesa quasi 5 MB e il server le dà fino a 25 s
 * più il login (V-19: da misurare nella prova reale).
 */
export const INSTALLED_TIMEOUT_MS = 45_000;

/**
 * Oltre questo tempo l'azione si annulla. Di solito il server impiega qualche secondo: stato dal feed, login,
 * pagina Mod, comando e, per verificare l'esito, fino a tre letture della pagina (D-117). Con GIANTS lento può
 * arrivare a più di un minuto: meglio aspettare che dire «non ha risposto» prima della risposta vera (V-19).
 */
export const MOD_ACTION_TIMEOUT_MS = 100_000;

const TICK_MS = 1000;

const NETWORK_ERROR =
  'Impossibile contattare il sito: controlla la connessione. Non so se la modifica è arrivata: aggiorna l’elenco prima di riprovare.';
const CLIENT_TIMEOUT_ERROR =
  'Il sito non ha risposto in tempo: la modifica potrebbe essere stata eseguita lo stesso. Aggiorna l’elenco prima di riprovare.';
const GENERIC_ERROR = 'Modifica non riuscita: aggiorna l’elenco prima di riprovare.';
const LIST_NETWORK_ERROR = 'Impossibile contattare il sito: controlla la connessione.';
const LIST_TIMEOUT_ERROR = 'Il sito non ha risposto in tempo mentre leggeva l’elenco delle mod.';
const LIST_GENERIC_ERROR = 'Non sono riuscito a leggere l’elenco delle mod dal server.';

// Errori dopo i quali si sa che nessuna modifica è partita: il server li dà prima di toccare GIANTS, o GIANTS
// ha rifiutato l'accesso. Per gli altri non si afferma nulla
export const NOT_SENT: ReadonlySet<string> = new Set<ApiError['error']>([
  'FORBIDDEN_ORIGIN',
  'COMMANDS_DISABLED',
  'COOLDOWN',
  'STATE_CONFLICT',
  'FEED_UNAVAILABLE',
  'GIANTS_LOGIN_FAILED',
  'INVALID_REQUEST',
]);

// Il server apre l'attesa di 60 s solo quando arriva a GIANTS: con questi errori non c'è stato alcun accesso, o la
// pagina ha fatto rifiutare l'azione prima dell'invio (STATE_CONFLICT)
export const NO_WAIT: ReadonlySet<string> = new Set<ApiError['error']>([
  'FORBIDDEN_ORIGIN',
  'COMMANDS_DISABLED',
  'STATE_CONFLICT',
  'FEED_UNAVAILABLE',
  'INVALID_REQUEST',
]);

// Dopo questi errori l'elenco che si ha davanti non è cambiato per colpa dell'azione: non serve rileggerlo
export const NO_RELOAD: ReadonlySet<string> = new Set<ApiError['error']>([
  'FORBIDDEN_ORIGIN',
  'COMMANDS_DISABLED',
  'COOLDOWN',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Codice e attesa dell'errore dell'API (`{ error, message, retryAfterSec }`), se la risposta ha quella forma. */
export function readApiError(
  error: unknown,
): { code: string; retryAfterSec: number | null } | null {
  if (!(error instanceof HttpErrorResponse) || !isRecord(error.error)) return null;
  const { error: code, retryAfterSec } = error.error;
  if (typeof code !== 'string') return null;
  return {
    code,
    retryAfterSec:
      typeof retryAfterSec === 'number' && Number.isFinite(retryAfterSec) ? retryAfterSec : null,
  };
}

export function actionErrorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return CLIENT_TIMEOUT_ERROR;
  if (error instanceof HttpErrorResponse && error.status === 0) return NETWORK_ERROR;
  return readApiMessage(error) ?? GENERIC_ERROR;
}

function listErrorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return LIST_TIMEOUT_ERROR;
  if (error instanceof HttpErrorResponse && error.status === 0) return LIST_NETWORK_ERROR;
  return readApiMessage(error) ?? LIST_GENERIC_ERROR;
}

/** Il nome tecnico di una mod: il file senza `.zip`, come lo scrive il salvataggio. */
export function technicalName(file: string): string {
  return file.replace(/\.zip$/, '');
}

/**
 * Gestione delle mod dal sito (R-45, D-109, D-119; 02-design.md §6.5): la modalità «Gestisci» dell'elenco, l'elenco
 * letto da GIANTS, le mod scelte, il dialogo di conferma e l'attesa di 60 s. Come il CommandStore lo fornisce la
 * AppShell: un dialogo aperto non sopravvive al logout e l'attesa resta se si cambia pagina.
 * Dopo un'azione riuscita l'elenco è quello che il server ha riletto da GIANTS: nessuna richiesta in più.
 */
@Injectable()
export class ModManageStore {
  private readonly http = inject(HttpClient);

  private readonly modeOn = signal(false);
  private readonly current = signal<InstalledList | null>(null);
  private readonly pending = signal(false);
  private readonly failure = signal<string | null>(null);
  private readonly chosen = signal<readonly string[]>([]);
  private readonly dialogState = signal<ManageDialogState | null>(null);
  // Fine dell'attesa, in millisecondi; l'orologio è un signal così il template scende da solo ogni secondo
  private readonly cooldownUntil = signal<number | null>(null);
  private readonly now = signal(Date.now());

  private tickTimer: ReturnType<typeof setInterval> | undefined;
  private listRequest: Subscription | undefined;
  private actionRequest: Subscription | undefined;

  /** Vero mentre l'elenco mostra la gestione. */
  readonly managing = this.modeOn.asReadonly();
  /** L'elenco letto da GIANTS; null prima della prima lettura riuscita. */
  readonly list = this.current.asReadonly();
  /** Vero durante la lettura dell'elenco. */
  readonly loading = this.pending.asReadonly();
  /** Errore dell'ultima lettura, in italiano; resta finché una lettura non riesce. */
  readonly error = this.failure.asReadonly();
  /** I file scelti con la casella, nell'ordine in cui sono stati scelti. */
  readonly selected = this.chosen.asReadonly();
  /** Il dialogo aperto; null = chiuso. */
  readonly dialog = this.dialogState.asReadonly();
  /** Vero dall'invio alla risposta. */
  readonly sending = computed(() => this.dialogState()?.phase === 'sending');
  /** Secondi prima che le azioni tornino possibili; 0 = possibili (D-109). */
  readonly cooldownSec = computed(() => {
    const until = this.cooldownUntil();
    if (until === null) return 0;
    return Math.max(0, Math.ceil((until - this.now()) / TICK_MS));
  });

  /** Le mod scelte, come stanno nell'elenco; le scelte che non ci sono più si ignorano. */
  readonly selectedMods = computed<readonly InstalledMod[]>(() => {
    const byFile = new Map((this.current()?.mods ?? []).map((mod) => [mod.file, mod]));
    return this.chosen().flatMap((file) => byFile.get(file) ?? []);
  });
  /** Le scelte non attive: si possono attivare. */
  readonly toActivate = computed(() => this.selectedMods().filter((mod) => !mod.active));
  /** Le scelte attive e non bloccate: si possono disattivare. */
  readonly toDeactivate = computed(() =>
    this.selectedMods().filter((mod) => mod.active && mod.neededBy === null),
  );

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.stopTick();
      // La risposta di una richiesta in corso non serve più a nessuno
      this.listRequest?.unsubscribe();
      this.actionRequest?.unsubscribe();
    });
  }

  /** Entra in «Gestisci» e rilegge l'elenco da GIANTS: i dati di una gestione precedente possono essere vecchi. */
  open(): void {
    this.modeOn.set(true);
    this.load();
  }

  /** Esce da «Gestisci»; non durante un invio. Le mod scelte si dimenticano. */
  close(): void {
    if (this.sending()) return;
    this.dialogState.set(null);
    this.chosen.set([]);
    this.modeOn.set(false);
  }

  /** Rilegge l'elenco da GIANTS («Aggiorna»). Un solo invio alla volta; l'elenco vecchio resta finché non arriva il nuovo. */
  load(): void {
    if (this.pending()) return;
    this.pending.set(true);
    this.listRequest = this.http
      .get<InstalledModsResponse>(INSTALLED_URL)
      .pipe(timeout(INSTALLED_TIMEOUT_MS))
      .subscribe({
        next: (response) => {
          this.listRequest = undefined;
          this.current.set({
            mods: response.mods,
            savegame: response.savegameMods === null ? null : new Set(response.savegameMods),
            checkedAt: response.checkedAt,
          });
          this.dropVanished();
          this.failure.set(null);
          this.pending.set(false);
        },
        error: (error: unknown) => {
          this.listRequest = undefined;
          // Il 401 lo gestisce l'interceptor, che riporta al login (R-02)
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.failure.set(listErrorMessage(error));
          }
          this.pending.set(false);
        },
      });
  }

  /** Spunta o toglie la casella di una mod. Al massimo 5 per volta (D-109): la sesta non si spunta. */
  toggle(file: string): void {
    if (this.dialogState() !== null) return;
    const chosen = this.chosen();
    if (chosen.includes(file)) {
      this.chosen.set(chosen.filter((candidate) => candidate !== file));
      return;
    }
    if (chosen.length >= MAX_MODS_PER_ACTION) return;
    if (!(this.current()?.mods ?? []).some((mod) => mod.file === file)) return;
    this.chosen.set([...chosen, file]);
  }

  clearSelection(): void {
    if (this.dialogState() === null) this.chosen.set([]);
  }

  /**
   * Installa da ModHub (T-52, D-121) usa la stessa attesa di 60 s delle altre azioni sulle mod: parte dal clic,
   * e dura `seconds` (il server può dire quanto manca, se l'attesa era già in corso).
   */
  startWait(seconds: number = MOD_COOLDOWN_SEC): void {
    this.startCooldown(Date.now() + seconds * TICK_MS);
  }

  /** Toglie l'attesa: il server non è arrivato a GIANTS, quindi non l'ha aperta. */
  clearWait(): void {
    this.cooldownUntil.set(null);
  }

  /**
   * Prende un elenco riletto da GIANTS fuori da `load()`: la risposta di Installa o una rilettura del dialogo di
   * ModHub (D-121). Il salvataggio resta quello già letto. Le scelte di mod sparite si dimenticano.
   */
  adoptList(response: {
    readonly mods: readonly InstalledMod[];
    readonly checkedAt: string;
  }): void {
    this.current.set({
      mods: response.mods,
      savegame: this.current()?.savegame ?? null,
      checkedAt: response.checkedAt,
    });
    this.failure.set(null);
    this.dropVanished();
  }

  /**
   * Apre la conferma. Attiva e Disattiva agiscono sulle mod scelte che ne hanno bisogno (le non attive per
   * Attiva, le attive per Disattiva); Elimina su una mod sola, `file`. Non fa nulla con un dialogo già aperto,
   * durante l'attesa, mentre l'elenco si sta rileggendo (la risposta potrebbe sovrascrivere l'esito) o senza
   * mod su cui agire.
   */
  ask(action: ManageAction, file?: string): void {
    const list = this.current();
    if (list === null || this.dialogState() !== null || this.cooldownSec() > 0 || this.pending()) {
      return;
    }
    const mods = this.modsFor(action, file);
    if (mods.length === 0) return;
    const savegame = list.savegame;
    this.dialogState.set({
      action,
      phase: 'confirm',
      mods,
      inSavegame:
        savegame === null ? [] : mods.filter((mod) => savegame.has(technicalName(mod.file))),
      savegameKnown: savegame !== null,
      message: null,
      notSent: false,
    });
  }

  /** «Attiva», «Disattiva» o «Elimina»: invia l'azione. Un solo invio alla volta. */
  confirm(): void {
    const dialog = this.dialogState();
    if (dialog?.phase !== 'confirm') return;
    const files = dialog.mods.map((mod) => mod.file);
    this.dialogState.set({ ...dialog, phase: 'sending' });
    // L'attesa parte dal clic: il server la rinnova a ogni accesso a GIANTS, anche se fallisce
    this.startCooldown(Date.now() + MOD_COOLDOWN_SEC * TICK_MS);
    const body = dialog.action === 'delete' ? { file: files[0] } : { files };
    this.actionRequest = this.http
      .post<ModsActionResponse>(ACTION_URLS[dialog.action], body)
      .pipe(timeout(MOD_ACTION_TIMEOUT_MS))
      .subscribe({
        next: (response) => this.succeed(dialog, response),
        error: (error: unknown) => this.fail(dialog, error),
      });
  }

  /** Chiude il dialogo, ma non durante l'invio: la risposta non si può perdere. */
  dismiss(): void {
    if (this.sending()) return;
    this.dialogState.set(null);
  }

  private modsFor(action: ManageAction, file: string | undefined): readonly InstalledMod[] {
    if (action === 'activate') return this.toActivate();
    if (action === 'deactivate') return this.toDeactivate();
    // Una mod bloccata da altre non si elimina: GIANTS non lo permette
    const mod = (this.current()?.mods ?? []).find((candidate) => candidate.file === file);
    return mod === undefined || mod.neededBy !== null ? [] : [mod];
  }

  private succeed(dialog: ManageDialogState, response: ModsActionResponse): void {
    this.actionRequest = undefined;
    const list = this.current();
    this.current.set({
      mods: response.mods,
      savegame: list?.savegame ?? null,
      checkedAt: response.checkedAt,
    });
    this.failure.set(null);
    const done = new Set(dialog.mods.map((mod) => mod.file));
    this.chosen.set(this.chosen().filter((file) => !done.has(file)));
    this.dropVanished();
    this.dialogState.set({ ...dialog, phase: 'done', message: null, notSent: false });
  }

  private fail(dialog: ManageDialogState, error: unknown): void {
    this.actionRequest = undefined;
    // Il 401 lo gestisce l'interceptor, che riporta al login: qui non serve nessun avviso (R-02)
    if (error instanceof HttpErrorResponse && error.status === 401) {
      this.dialogState.set(null);
      return;
    }
    const api = readApiError(error);
    if (api !== null && NO_WAIT.has(api.code)) this.cooldownUntil.set(null);
    // Attesa già in corso per questo browser (pagina ricaricata): si riparte dal tempo del server
    if (api?.code === 'COOLDOWN' && api.retryAfterSec !== null) {
      this.startCooldown(Date.now() + api.retryAfterSec * TICK_MS);
    }
    this.dialogState.set({
      ...dialog,
      phase: 'failed',
      message: actionErrorMessage(error),
      notSent: api !== null && NOT_SENT.has(api.code),
    });
    // L'elenco che si ha davanti può non essere più quello vero: lo si rilegge subito, in silenzio
    if (api === null || !NO_RELOAD.has(api.code)) this.load();
  }

  // Le mod scelte che l'elenco nuovo non ha più (eliminate, o tolte da un'altra parte) non restano scelte
  private dropVanished(): void {
    const files = new Set((this.current()?.mods ?? []).map((mod) => mod.file));
    const chosen = this.chosen();
    const kept = chosen.filter((file) => files.has(file));
    if (kept.length !== chosen.length) this.chosen.set(kept);
  }

  private startCooldown(until: number): void {
    this.cooldownUntil.set(until);
    this.now.set(Date.now());
    this.tickTimer ??= setInterval(() => this.onTick(), TICK_MS);
  }

  // L'orologio gira finché c'è un'attesa da mostrare
  private onTick(): void {
    this.now.set(Date.now());
    if (this.cooldownSec() > 0) return;
    this.cooldownUntil.set(null);
    this.stopTick();
  }

  private stopTick(): void {
    clearInterval(this.tickTimer);
    this.tickTimer = undefined;
  }
}
