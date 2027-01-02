import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { timeout, type Subscription } from 'rxjs';
import type {
  InstalledMod,
  InstalledModsResponse,
  ModsActionResponse,
} from '../../../shared/api-types';
import { MAX_MODS_PER_ACTION, type ModAction } from '../../../shared/commands';
import { readApiError } from './api-error';
import { BLOB_UPLOADER } from './blob-upload';
import {
  NOT_SENT,
  NO_RELOAD,
  NO_WAIT,
  actionErrorMessage,
  listErrorMessage,
} from './mod-manage-errors';
import { ModUploadFlow } from './mod-upload-flow';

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
  private readonly changeCount = signal(0);
  private readonly dialogState = signal<ManageDialogState | null>(null);
  // Fine dell'attesa, in millisecondi; l'orologio è un signal così il template scende da solo ogni secondo
  private readonly cooldownUntil = signal<number | null>(null);
  private readonly now = signal(Date.now());

  private tickTimer: ReturnType<typeof setInterval> | undefined;
  private listRequest: Subscription | undefined;
  private actionRequest: Subscription | undefined;

  // «Carica zip» sta in una classe sua, ma usa lo stesso elenco, la stessa attesa e lo stesso orologio
  private readonly uploadFlow = new ModUploadFlow(this.http, inject(BLOB_UPLOADER), {
    now: this.now.asReadonly(),
    modsIfIdle: () => this.listIfIdle()?.mods ?? null,
    replaceList: (response) => this.replaceList(response),
    reload: () => this.load(),
    startCooldown: (sec = MOD_COOLDOWN_SEC) => this.startCooldown(Date.now() + sec * TICK_MS),
    startTick: () => this.startTick(),
  });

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
  readonly upload = this.uploadFlow.state;
  /** Vero dal clic su «Carica» alla risposta: la pagina non si chiude e non si tocca altro. */
  readonly uploading = this.uploadFlow.running;
  /** Secondi dall'inizio dell'invio a GIANTS (fase 2); 0 se non è iniziato. */
  readonly sendingSec = this.uploadFlow.sendingSec;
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
      this.uploadFlow.destroy();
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
    if (this.isBusy()) return;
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
    const list = this.listIfIdle();
    if (list === null) return;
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

  /** Il file scelto con il selettore: apre il dialogo «Carica zip» con i controlli. */
  pickUpload(file: File): void {
    this.uploadFlow.pick(file);
  }

  /** «Carica»: carica lo zip sul sito e lo fa inoltrare a GIANTS. */
  confirmUpload(): void {
    this.uploadFlow.confirm();
  }

  /** Chiude il dialogo «Carica zip», ma non durante il caricamento. */
  dismissUpload(): void {
    this.uploadFlow.dismiss();
  }

  // L'elenco se si può iniziare un'azione ora; null senza elenco, con un dialogo aperto, durante l'attesa di 60 s o
  // mentre l'elenco si rilegge (la risposta potrebbe sovrascrivere l'esito)
  private listIfIdle(): InstalledList | null {
    return this.isBusy() || this.cooldownSec() > 0 || this.pending() ? null : this.current();
  }

  // L'elenco riletto dal server dopo un'azione; il salvataggio non cambia
  private replaceList(response: ModsActionResponse): void {
    this.current.set({
      mods: response.mods,
      savegame: this.current()?.savegame ?? null,
      checkedAt: response.checkedAt,
    });
    this.failure.set(null);
    this.dropVanished();
  }

  // Un dialogo qualunque aperto: l'elenco non si tocca finché non si chiude
  private isBusy(): boolean {
    return this.dialogState() !== null || this.upload() !== null;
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
    this.changeCount.update((count) => count + 1);
    const done = new Set(dialog.mods.map((mod) => mod.file));
    this.chosen.set(this.chosen().filter((file) => !done.has(file)));
    this.replaceList(response);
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
