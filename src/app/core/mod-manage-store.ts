import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { TimeoutError, timeout, type Subscription } from 'rxjs';
import type {
  ApiError,
  InstalledMod,
  InstalledModsResponse,
  ModsActionResponse,
} from '../../../shared/api-types';
import { MAX_MODS_PER_ACTION, modUploadPathname, type ModAction } from '../../../shared/commands';
import { readApiMessage } from './auth';
import { BLOB_UPLOADER } from './blob-upload';
import { nameProblem, sizeProblem, type NameProblem, type SizeProblem } from './mod-upload';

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

/**
 * Le schermate del dialogo «Carica zip» (R-46, D-129): scelta e controlli, caricamento sul sito (percentuale vera),
 * invio a GIANTS (solo il tempo trascorso), fatto, errore.
 */
export type UploadPhase = 'confirm' | 'uploading' | 'sending' | 'done' | 'failed';

export interface UploadDialogState {
  readonly phase: UploadPhase;
  readonly fileName: string;
  /** Byte del file scelto. */
  readonly size: number;
  /** Controlli fatti sul file e sull'elenco letto quando si è scelto il file. */
  readonly nameProblem: NameProblem | null;
  readonly sizeProblem: SizeProblem | null;
  /** Fase 1: la percentuale vera da 0 a 100. */
  readonly percent: number;
  /** Fase 1 finita: secondi che ci sono voluti, per «84 MB in 9 s». */
  readonly uploadedSec: number | null;
  /** Fase 2: quando è partito l'invio a GIANTS, in millisecondi. */
  readonly sendingSince: number | null;
  /** Solo in `failed`: il testo dell'errore, in italiano e senza dati sensibili (P-04). */
  readonly message: string | null;
  /** Solo in `failed`: vero se si sa che nessun file è arrivato a GIANTS (P-09). */
  readonly notSent: boolean;
}

const INSTALLED_URL = '/api/mods/installed';
const UPLOAD_TOKEN_URL = '/api/mods/upload-token';
const UPLOAD_FORWARD_URL = '/api/mods/upload-forward';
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

/** Il token per caricare è una richiesta piccola: oltre questo tempo si rinuncia. */
export const UPLOAD_TOKEN_TIMEOUT_MS = 30_000;

/**
 * L'inoltro a GIANTS dura fino a 260 s sul server, più la rilettura dell'elenco: la funzione ne ha 300 (D-128).
 * Si aspetta quel tempo più un po' di margine, meglio di dire «non ha risposto» prima della risposta vera.
 */
export const UPLOAD_FORWARD_TIMEOUT_MS = 310_000;

const TICK_MS = 1000;

const NETWORK_ERROR =
  'Impossibile contattare il sito: controlla la connessione. Non so se la modifica è arrivata: aggiorna l’elenco prima di riprovare.';
const CLIENT_TIMEOUT_ERROR =
  'Il sito non ha risposto in tempo: la modifica potrebbe essere stata eseguita lo stesso. Aggiorna l’elenco prima di riprovare.';
const GENERIC_ERROR = 'Modifica non riuscita: aggiorna l’elenco prima di riprovare.';
// Errori del caricamento di uno zip: non si sa se il file è arrivato a GIANTS, e non lo si afferma (P-09)
const UPLOAD_NETWORK_ERROR =
  'Impossibile contattare il sito: controlla la connessione. Non so se il file è arrivato: aggiorna l’elenco prima di riprovare.';
const UPLOAD_TIMEOUT_ERROR =
  'Il sito non ha risposto in tempo: il file potrebbe essere arrivato lo stesso. Aggiorna l’elenco prima di riprovare.';
const UPLOAD_GENERIC_ERROR = 'Caricamento non riuscito: aggiorna l’elenco prima di riprovare.';
// Il caricamento sul sito (Blob) non è arrivato in fondo: a GIANTS non è partito nulla, e il dialogo lo scrive da sé
const BLOB_ERROR = 'Il caricamento sul sito non è riuscito: controlla la connessione e riprova.';
const TOKEN_NETWORK_ERROR = 'Impossibile contattare il sito: controlla la connessione.';
const LIST_NETWORK_ERROR = 'Impossibile contattare il sito: controlla la connessione.';
const LIST_TIMEOUT_ERROR = 'Il sito non ha risposto in tempo mentre leggeva l’elenco delle mod.';
const LIST_GENERIC_ERROR = 'Non sono riuscito a leggere l’elenco delle mod dal server.';

// Errori dopo i quali si sa che nessuna modifica è partita: il server li dà prima di toccare GIANTS, o GIANTS
// ha rifiutato l'accesso. Per gli altri non si afferma nulla
const NOT_SENT: ReadonlySet<string> = new Set<ApiError['error']>([
  'FORBIDDEN_ORIGIN',
  'COMMANDS_DISABLED',
  'COOLDOWN',
  'STATE_CONFLICT',
  'FEED_UNAVAILABLE',
  'GIANTS_LOGIN_FAILED',
  'INVALID_REQUEST',
  'UPLOAD_NOT_CONFIGURED',
]);

// Il server apre l'attesa di 60 s solo quando arriva a GIANTS: con questi errori non c'è stato alcun accesso, o la
// pagina ha fatto rifiutare l'azione prima dell'invio (STATE_CONFLICT)
const NO_WAIT: ReadonlySet<string> = new Set<ApiError['error']>([
  'FORBIDDEN_ORIGIN',
  'COMMANDS_DISABLED',
  'STATE_CONFLICT',
  'FEED_UNAVAILABLE',
  'INVALID_REQUEST',
  'UPLOAD_NOT_CONFIGURED',
]);

// Dopo questi errori l'elenco che si ha davanti non è cambiato per colpa dell'azione: non serve rileggerlo
const NO_RELOAD: ReadonlySet<string> = new Set<ApiError['error']>([
  'FORBIDDEN_ORIGIN',
  'COMMANDS_DISABLED',
  'COOLDOWN',
  'UPLOAD_NOT_CONFIGURED',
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

function actionErrorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return CLIENT_TIMEOUT_ERROR;
  if (error instanceof HttpErrorResponse && error.status === 0) return NETWORK_ERROR;
  return readApiMessage(error) ?? GENERIC_ERROR;
}

/** L'errore di `upload-forward`: il sito, la rete o il tempo; mai «nessuna modifica» se non lo dice il server. */
function uploadErrorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return UPLOAD_TIMEOUT_ERROR;
  if (error instanceof HttpErrorResponse && error.status === 0) return UPLOAD_NETWORK_ERROR;
  return readApiMessage(error) ?? UPLOAD_GENERIC_ERROR;
}

/** L'errore della richiesta del token: nessun file è partito, qualunque sia la causa. */
function tokenErrorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse && error.status === 0) return TOKEN_NETWORK_ERROR;
  return readApiMessage(error) ?? BLOB_ERROR;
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
  private readonly blobUploader = inject(BLOB_UPLOADER);

  private readonly modeOn = signal(false);
  private readonly current = signal<InstalledList | null>(null);
  private readonly pending = signal(false);
  private readonly failure = signal<string | null>(null);
  private readonly chosen = signal<readonly string[]>([]);
  private readonly changeCount = signal(0);
  private readonly dialogState = signal<ManageDialogState | null>(null);
  private readonly uploadState = signal<UploadDialogState | null>(null);
  // Fine dell'attesa, in millisecondi; l'orologio è un signal così il template scende da solo ogni secondo
  private readonly cooldownUntil = signal<number | null>(null);
  private readonly now = signal(Date.now());

  private tickTimer: ReturnType<typeof setInterval> | undefined;
  private listRequest: Subscription | undefined;
  private actionRequest: Subscription | undefined;
  // Il file scelto per «Carica zip» e le richieste del caricamento: i File non stanno nei signal
  private uploadFile: File | null = null;
  private uploadAbort: AbortController | undefined;
  private tokenRequest: Subscription | undefined;
  private forwardRequest: Subscription | undefined;

  /** Vero mentre l'elenco mostra la gestione. */
  readonly managing = this.modeOn.asReadonly();
  /** L'elenco letto da GIANTS; null prima della prima lettura riuscita. */
  readonly list = this.current.asReadonly();
  /** Vero durante la lettura dell'elenco. */
  readonly loading = this.pending.asReadonly();
  /** Errore dell'ultima lettura, in italiano; resta finché una lettura non riesce. */
  readonly error = this.failure.asReadonly();
  /**
   * Quante volte un'azione ha cambiato, o può aver cambiato, le mod attive: la pagina Mod lo guarda per sapere se
   * rileggere l'«Elenco» uscendo da «Gestisci». Uno zip caricato non conta: la mod nuova resta non attiva (D-129).
   */
  readonly changes = this.changeCount.asReadonly();
  /** I file scelti con la casella, nell'ordine in cui sono stati scelti. */
  readonly selected = this.chosen.asReadonly();
  /** Il dialogo aperto; null = chiuso. */
  readonly dialog = this.dialogState.asReadonly();
  /** Vero dall'invio alla risposta. */
  readonly sending = computed(() => this.dialogState()?.phase === 'sending');
  /** Il dialogo «Carica zip»; null = chiuso. */
  readonly upload = this.uploadState.asReadonly();
  /** Vero dal clic su «Carica» alla risposta: la pagina non si chiude e non si tocca altro. */
  readonly uploading = computed(() => {
    const phase = this.uploadState()?.phase;
    return phase === 'uploading' || phase === 'sending';
  });
  /** Secondi dall'inizio dell'invio a GIANTS (fase 2); 0 se non è iniziato. */
  readonly sendingSec = computed(() => {
    const since = this.uploadState()?.sendingSince ?? null;
    return since === null ? 0 : Math.max(0, Math.floor((this.now() - since) / TICK_MS));
  });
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
      this.tokenRequest?.unsubscribe();
      this.forwardRequest?.unsubscribe();
      this.uploadAbort?.abort();
    });
  }

  /** Entra in «Gestisci» e rilegge l'elenco da GIANTS: i dati di una gestione precedente possono essere vecchi. */
  open(): void {
    this.modeOn.set(true);
    this.load();
  }

  /** Esce da «Gestisci»; non durante un invio. Le mod scelte si dimenticano. */
  close(): void {
    if (this.sending() || this.uploading()) return;
    this.dialogState.set(null);
    this.dismissUpload();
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
    if (this.dialogState() !== null || this.uploadState() !== null) return;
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
   * Apre la conferma. Attiva e Disattiva agiscono sulle mod scelte che ne hanno bisogno (le non attive per
   * Attiva, le attive per Disattiva); Elimina su una mod sola, `file`. Non fa nulla con un dialogo già aperto,
   * durante l'attesa, mentre l'elenco si sta rileggendo (la risposta potrebbe sovrascrivere l'esito) o senza
   * mod su cui agire.
   */
  ask(action: ManageAction, file?: string): void {
    const list = this.current();
    if (list === null || this.isBusy() || this.cooldownSec() > 0 || this.pending()) return;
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

  // --- «Carica zip» (R-46, D-128, D-129) ----------------------------------------------------

  /**
   * Il file scelto con il selettore: apre il dialogo con i controlli (nome ammesso e libero, peso entro il limite).
   * Non fa nulla senza elenco, con un altro dialogo aperto, durante l'attesa di 60 s o mentre l'elenco si rilegge.
   */
  pickUpload(file: File): void {
    const list = this.current();
    if (list === null || this.isBusy() || this.cooldownSec() > 0 || this.pending()) return;
    this.uploadFile = file;
    this.uploadState.set({
      phase: 'confirm',
      fileName: file.name,
      size: file.size,
      nameProblem: nameProblem(file.name, list.mods),
      sizeProblem: sizeProblem(file.size),
      percent: 0,
      uploadedSec: null,
      sendingSince: null,
      message: null,
      notSent: false,
    });
  }

  /**
   * «Carica»: chiede il token al sito, carica il file sul Blob privato (fase 1) e poi chiede al sito di inoltrarlo a
   * GIANTS (fase 2). Parte solo se i controlli passano; un solo caricamento alla volta.
   */
  confirmUpload(): void {
    const state = this.uploadState();
    const file = this.uploadFile;
    if (state?.phase !== 'confirm' || file === null) return;
    if (state.nameProblem !== null || state.sizeProblem !== null) return;
    this.uploadState.set({ ...state, phase: 'uploading', percent: 0 });
    const pathname = modUploadPathname(crypto.randomUUID(), state.fileName);
    const startedAt = Date.now();
    this.uploadAbort = new AbortController();
    const event = {
      type: 'blob.generate-client-token',
      payload: { pathname, clientPayload: null, multipart: true },
    };
    this.tokenRequest = this.http
      .post<{ clientToken: string }>(UPLOAD_TOKEN_URL, event)
      .pipe(timeout(UPLOAD_TOKEN_TIMEOUT_MS))
      .subscribe({
        next: ({ clientToken }) => void this.putBlob(file, pathname, clientToken, startedAt),
        error: (error: unknown) => this.failUpload(error, tokenErrorMessage(error), true),
      });
  }

  /** Chiude il dialogo, ma non durante il caricamento: la risposta non si può perdere. */
  dismissUpload(): void {
    if (this.uploading()) return;
    this.uploadState.set(null);
    this.uploadFile = null;
  }

  // Fase 1: il file va a Vercel Blob a pezzi; la percentuale è quella vera della libreria
  private async putBlob(
    file: File,
    pathname: string,
    clientToken: string,
    startedAt: number,
  ): Promise<void> {
    const signal = this.uploadAbort?.signal;
    if (signal === undefined) return;
    try {
      await this.blobUploader({
        pathname,
        file,
        clientToken,
        signal,
        onProgress: (percent) => this.setPercent(percent),
      });
    } catch (error) {
      // Pagina chiusa o store distrutto: nessuno aspetta più una risposta
      if (!signal.aborted) this.failUpload(error, BLOB_ERROR, true);
      return;
    }
    if (!signal.aborted)
      this.forwardUpload(pathname, Math.round((Date.now() - startedAt) / TICK_MS));
  }

  private setPercent(percent: number): void {
    const clamped = Math.min(100, Math.max(0, Math.round(percent)));
    this.uploadState.update((state) =>
      state?.phase === 'uploading' ? { ...state, percent: clamped } : state,
    );
  }

  // Fase 2: il sito legge il Blob e lo manda a GIANTS; l'orologio gira per i secondi trascorsi
  private forwardUpload(pathname: string, uploadedSec: number): void {
    this.uploadState.update((state) =>
      state === null
        ? state
        : { ...state, phase: 'sending', percent: 100, uploadedSec, sendingSince: Date.now() },
    );
    this.startTick();
    this.forwardRequest = this.http
      .post<ModsActionResponse>(UPLOAD_FORWARD_URL, { pathname })
      .pipe(timeout(UPLOAD_FORWARD_TIMEOUT_MS))
      .subscribe({
        next: (response) => this.succeedUpload(response),
        error: (error: unknown) => this.failUpload(error, uploadErrorMessage(error), false),
      });
  }

  private succeedUpload(response: ModsActionResponse): void {
    this.forwardRequest = undefined;
    this.current.set({
      mods: response.mods,
      savegame: this.current()?.savegame ?? null,
      checkedAt: response.checkedAt,
    });
    this.failure.set(null);
    this.dropVanished();
    // Il server apre l'attesa di 60 s alla risposta: da qui si conta anche qui
    this.startCooldown(Date.now() + MOD_COOLDOWN_SEC * TICK_MS);
    this.uploadState.update((state) =>
      state === null ? state : { ...state, phase: 'done', message: null, notSent: false },
    );
  }

  /** `beforeSend`: l'errore viene dal token o dal Blob, quindi a GIANTS non è partito nulla. */
  private failUpload(error: unknown, message: string, beforeSend: boolean): void {
    this.tokenRequest = undefined;
    this.forwardRequest = undefined;
    // Il 401 lo gestisce l'interceptor, che riporta al login: qui non serve nessun avviso (R-02)
    if (error instanceof HttpErrorResponse && error.status === 401) {
      this.uploadState.set(null);
      this.uploadFile = null;
      return;
    }
    const api = readApiError(error);
    if (!beforeSend) this.waitAfterUpload(api);
    this.uploadState.update((state) =>
      state === null
        ? state
        : {
            ...state,
            phase: 'failed',
            message,
            notSent: beforeSend || (api !== null && NOT_SENT.has(api.code)),
          },
    );
    // L'elenco che si ha davanti può non essere più quello vero: lo si rilegge in silenzio, se il file è partito
    if (!beforeSend && (api === null || !NO_RELOAD.has(api.code))) this.load();
  }

  // Il server apre l'attesa di 60 s solo se è arrivato a GIANTS; con un errore di altro genere non c'è attesa
  private waitAfterUpload(api: { code: string; retryAfterSec: number | null } | null): void {
    if (api?.code === 'COOLDOWN' && api.retryAfterSec !== null) {
      this.startCooldown(Date.now() + api.retryAfterSec * TICK_MS);
    } else if (api === null || !NO_WAIT.has(api.code)) {
      this.startCooldown(Date.now() + MOD_COOLDOWN_SEC * TICK_MS);
    }
  }

  // Un dialogo qualunque aperto: l'elenco non si tocca finché non si chiude
  private isBusy(): boolean {
    return this.dialogState() !== null || this.uploadState() !== null;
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
    this.changeCount.update((count) => count + 1);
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
    if (api === null || !NO_RELOAD.has(api.code)) {
      this.changeCount.update((count) => count + 1);
      this.load();
    }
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
    this.startTick();
  }

  private startTick(): void {
    this.now.set(Date.now());
    this.tickTimer ??= setInterval(() => this.onTick(), TICK_MS);
  }

  // L'orologio gira finché c'è un'attesa da mostrare o un invio a GIANTS di cui contare i secondi
  private onTick(): void {
    this.now.set(Date.now());
    if (this.cooldownSec() > 0 || this.uploading()) return;
    this.cooldownUntil.set(null);
    this.stopTick();
  }

  private stopTick(): void {
    clearInterval(this.tickTimer);
    this.tickTimer = undefined;
  }
}
