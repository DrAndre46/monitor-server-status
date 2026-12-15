import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { TimeoutError, timeout, type Subscription } from 'rxjs';
import type {
  InstalledMod,
  InstalledModsResponse,
  ModHubCatalogResponse,
  ModHubEntry,
  ModInstallResponse,
} from '../../../shared/api-types';
import { parseModHubInput, type ModHubInput } from '../../../shared/commands';
import { readApiMessage } from './auth';
import {
  INSTALLED_TIMEOUT_MS,
  ModManageStore,
  NOT_SENT,
  NO_RELOAD,
  NO_WAIT,
  actionErrorMessage,
  readApiError,
} from './mod-manage-store';

/**
 * Le schermate del dialogo di ModHub: `link` (campo per numero o link), `confirm` (mod scelta dal catalogo), `sending`
 * (richiesta al server), `waiting` (rilettura dell'elenco ogni 10 s), `done`, `waited` (3 minuti senza la mod, non è un
 * errore) e `failed`.
 */
export type HubPhase = 'link' | 'confirm' | 'sending' | 'waiting' | 'done' | 'waited' | 'failed';

export interface HubDialogState {
  readonly phase: HubPhase;
  /** La mod scelta dal catalogo; null se si installa da numero o link. */
  readonly entry: ModHubEntry | null;
  /** Il numero della mod da installare; null finché il campo non è riconosciuto. */
  readonly id: string | null;
  /** Solo in `done`: le mod comparse nell'elenco, come le dice GIANTS. */
  readonly added: readonly InstalledMod[];
  /** Solo in `failed`: il testo dell'errore, in italiano e senza dati sensibili (P-04). */
  readonly message: string | null;
  /** Solo in `failed`: vero se si sa che nessuna richiesta è partita (P-09). */
  readonly notSent: boolean;
  /** Solo in `waited`: vero se le ultime riletture sono fallite, quindi non si sa se la mod è arrivata. */
  readonly unchecked: boolean;
}

const CATALOG_URL = '/api/mods/catalog';
const INSTALL_URL = '/api/mods/install';
const INSTALLED_URL = '/api/mods/installed';

/** Come per l'elenco: la pagina Mod di GIANTS pesa circa 5 MB e il server le dà fino a 25 s più il login (V-20). */
export const CATALOG_TIMEOUT_MS = 45_000;

/**
 * Oltre questo tempo l'invio si annulla: stato dal feed, login, pagina Mod, comando fino a 60 s e le riletture
 * (D-120). Meglio aspettare che dire «non ha risposto» prima della risposta vera.
 */
export const INSTALL_TIMEOUT_MS = 150_000;

/** Ogni quanto si rilegge l'elenco mentre si aspetta la mod, e per quanto: dal clic su «Installa» (D-121). */
export const POLL_EVERY_MS = 10_000;
export const WAIT_LIMIT_MS = 180_000;

const TICK_MS = 1000;

const CATALOG_NETWORK_ERROR = 'Impossibile contattare il sito: controlla la connessione.';
const CATALOG_TIMEOUT_ERROR = 'Il sito non ha risposto in tempo mentre leggeva il catalogo ModHub.';
const CATALOG_GENERIC_ERROR = 'Non sono riuscito a leggere il catalogo ModHub dal server.';

function catalogErrorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return CATALOG_TIMEOUT_ERROR;
  if (error instanceof HttpErrorResponse && error.status === 0) return CATALOG_NETWORK_ERROR;
  return readApiMessage(error) ?? CATALOG_GENERIC_ERROR;
}

/**
 * Installa da ModHub (R-45, D-120, D-121; 02-design.md §6.5): il catalogo letto da GIANTS, il dialogo per scegliere o
 * incollare la mod e l'attesa fino a 3 minuti che compaia nell'elenco. Come il ModManageStore lo fornisce la AppShell,
 * e ne usa l'attesa di 60 s e l'elenco: dopo l'invio l'elenco di «Gestisci» è quello riletto da GIANTS. Con «Fine»
 * (fuori da «Gestisci») il catalogo si dimentica.
 */
@Injectable()
export class ModHubStore {
  private readonly http = inject(HttpClient);
  private readonly manage = inject(ModManageStore);

  private readonly catalogState = signal<ModHubCatalogResponse | null>(null);
  private readonly catalogPending = signal(false);
  private readonly catalogFailure = signal<string | null>(null);
  // Categoria chiesta e non ancora arrivata: il menu mostra la scelta subito, e torna indietro se la lettura fallisce
  private readonly wantedCategory = signal<number | null>(null);
  private readonly dialogState = signal<HubDialogState | null>(null);
  private readonly typed = signal('');
  // Inizio dell'installazione e orologio: l'orologio è un signal così il dialogo scende da solo ogni secondo
  private readonly startedAt = signal<number | null>(null);
  private readonly now = signal(Date.now());

  private lastQuery: { readonly category: number; readonly page: number } = {
    category: 1,
    page: 1,
  };
  private catalogRequest: Subscription | undefined;
  private installRequest: Subscription | undefined;
  private pollRequest: Subscription | undefined;
  private baseline: ReadonlySet<string> = new Set();
  private nextPollAt = 0;
  private lastPollFailed = false;
  private tickTimer: ReturnType<typeof setInterval> | undefined;

  /** La pagina del catalogo; null prima della prima lettura riuscita. */
  readonly catalog = this.catalogState.asReadonly();
  /** Vero durante la lettura del catalogo. */
  readonly loading = this.catalogPending.asReadonly();
  /** Errore dell'ultima lettura, in italiano; resta finché una lettura non riesce. */
  readonly error = this.catalogFailure.asReadonly();
  /** Il dialogo aperto; null = chiuso. */
  readonly dialog = this.dialogState.asReadonly();
  /** Il testo del campo «Da link». */
  readonly linkText = this.typed.asReadonly();
  /** Cosa si è riconosciuto nel campo: il numero, o perché non va (3C). */
  readonly linkInput = computed<ModHubInput>(() => parseModHubInput(this.typed()));

  /** La categoria da mostrare nel menu: quella chiesta, se la lettura è in corso. */
  readonly category = computed(() => this.wantedCategory() ?? this.catalogState()?.category ?? 1);

  /** Secondi dal clic su «Installa», per il dialogo. */
  readonly elapsedSec = computed(() => {
    const started = this.startedAt();
    return started === null ? 0 : Math.max(0, Math.floor((this.now() - started) / TICK_MS));
  });

  /**
   * I file già sul server: l'elenco più recente tra quello del catalogo e quello di «Gestisci» (può averlo riletto
   * dopo, per esempio dopo un'installazione).
   */
  readonly installedFiles = computed<ReadonlySet<string>>(() => {
    const catalog = this.catalogState();
    const list = this.manage.list();
    if (list !== null && (catalog === null || list.checkedAt >= catalog.checkedAt)) {
      return new Set(list.mods.map((mod) => mod.file));
    }
    return new Set(catalog?.installedFiles ?? []);
  });

  /** Ci sono altre mod prima o dopo la pagina letta. */
  readonly hasPrevious = computed(() => (this.catalogState()?.page ?? 1) > 1);
  readonly hasNext = computed(() => {
    const catalog = this.catalogState();
    return catalog !== null && catalog.to < catalog.total;
  });

  constructor() {
    // Con «Fine» (o lasciando «Gestisci» in altro modo) il catalogo e il dialogo si dimenticano
    effect(() => {
      if (!this.manage.managing()) untracked(() => this.reset());
    });
    inject(DestroyRef).onDestroy(() => this.cancelAll());
  }

  /** Apre la vista «ModHub»: legge la prima pagina («All») se non c'è ancora nulla. Altro non si rilegge da solo. */
  openCatalog(): void {
    if (this.catalogState() === null && !this.catalogPending()) {
      this.loadCatalog(this.lastQuery.category, this.lastQuery.page);
    }
  }

  /** Rilegge l'ultima pagina chiesta («Riprova»). */
  reloadCatalog(): void {
    this.loadCatalog(this.lastQuery.category, this.lastQuery.page);
  }

  /** Cambia categoria: si riparte dalla prima pagina. */
  chooseCategory(category: number): void {
    this.loadCatalog(category, 1);
  }

  nextPage(): void {
    const catalog = this.catalogState();
    if (catalog !== null && this.hasNext()) this.loadCatalog(catalog.category, catalog.page + 1);
  }

  previousPage(): void {
    const catalog = this.catalogState();
    if (catalog !== null && this.hasPrevious())
      this.loadCatalog(catalog.category, catalog.page - 1);
  }

  private loadCatalog(category: number, page: number): void {
    // Un solo invio alla volta: la pagina costa circa 5 MB a GIANTS
    if (this.catalogPending()) return;
    this.catalogPending.set(true);
    this.wantedCategory.set(category);
    this.lastQuery = { category, page };
    this.catalogRequest = this.http
      .get<ModHubCatalogResponse>(CATALOG_URL, {
        params: { category: String(category), page: String(page) },
      })
      .pipe(timeout(CATALOG_TIMEOUT_MS))
      .subscribe({
        next: (response) => {
          this.catalogRequest = undefined;
          this.catalogState.set(response);
          this.lastQuery = { category: response.category, page: response.page };
          this.catalogFailure.set(null);
          this.wantedCategory.set(null);
          this.catalogPending.set(false);
        },
        error: (error: unknown) => {
          this.catalogRequest = undefined;
          // Il 401 lo gestisce l'interceptor, che riporta al login (R-02)
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.catalogFailure.set(catalogErrorMessage(error));
          }
          // Il menu torna alla pagina che si vede: l'ultima chiesta con successo
          const shown = this.catalogState();
          this.lastQuery =
            shown === null ? this.lastQuery : { category: shown.category, page: shown.page };
          this.wantedCategory.set(null);
          this.catalogPending.set(false);
        },
      });
  }

  // --- Dialogo ----------------------------------------------------------------------------------

  /** Apre la conferma per una mod del catalogo (3A). Non con un dialogo aperto o durante l'attesa di 60 s. */
  askEntry(entry: ModHubEntry): void {
    if (!this.canAsk()) return;
    this.dialogState.set(this.state('confirm', { entry, id: entry.id }));
  }

  /** Apre il dialogo «Da link». */
  askLink(): void {
    if (!this.canAsk()) return;
    this.typed.set('');
    this.dialogState.set(this.state('link'));
  }

  /** Il testo del campo «Da link»; conta solo con il dialogo aperto su quella schermata. */
  setLinkText(text: string): void {
    if (this.dialogState()?.phase === 'link') this.typed.set(text);
  }

  /** «Installa»: invia la richiesta. Un solo invio alla volta. */
  confirm(): void {
    const dialog = this.dialogState();
    if (dialog === null || (dialog.phase !== 'confirm' && dialog.phase !== 'link')) return;
    const parsed = this.linkInput();
    const id = dialog.entry?.id ?? (dialog.phase === 'link' && parsed.ok ? parsed.id : null);
    if (id === null) return;
    const sending: HubDialogState = { ...dialog, phase: 'sending', id };
    this.dialogState.set(sending);
    // L'attesa di 60 s parte dal clic, come per le altre azioni: il server la rinnova a ogni accesso a GIANTS
    this.manage.startWait();
    this.startedAt.set(Date.now());
    this.now.set(Date.now());
    this.startTick();
    this.installRequest = this.http
      .post<ModInstallResponse>(INSTALL_URL, { id })
      .pipe(timeout(INSTALL_TIMEOUT_MS))
      .subscribe({
        next: (response) => this.onSent(sending, response),
        error: (error: unknown) => this.onFailed(sending, error),
      });
  }

  /** Chiude il dialogo, ma non durante l'invio né l'attesa (per quella c'è «Smetti di aspettare»). */
  dismiss(): void {
    const phase = this.dialogState()?.phase;
    if (phase === undefined || phase === 'sending' || phase === 'waiting') return;
    this.dialogState.set(null);
  }

  /** «Smetti di aspettare»: il server può finire di scaricare dopo, ma il sito non controlla più. */
  stopWaiting(): void {
    if (this.dialogState()?.phase !== 'waiting') return;
    this.finishWaiting();
    this.dialogState.set(null);
  }

  /** «Aggiorna elenco» dopo i 3 minuti: rilegge l'elenco di «Gestisci» da GIANTS e chiude il dialogo. */
  refreshList(): void {
    if (this.dialogState()?.phase !== 'waited') return;
    this.dialogState.set(null);
    this.manage.load();
  }

  private canAsk(): boolean {
    return this.dialogState() === null && this.manage.cooldownSec() === 0;
  }

  private state(phase: HubPhase, parts: Partial<HubDialogState> = {}): HubDialogState {
    return {
      phase,
      entry: null,
      id: null,
      added: [],
      message: null,
      notSent: false,
      unchecked: false,
      ...parts,
    };
  }

  // La risposta del server: con file nuovi è fatta; senza, si aspetta e si rilegge (D-121)
  private onSent(dialog: HubDialogState, response: ModInstallResponse): void {
    this.installRequest = undefined;
    this.manage.adoptList(response);
    if (response.added.length > 0) {
      const added = new Set(response.added);
      this.finishWaiting();
      this.dialogState.set({
        ...dialog,
        phase: 'done',
        added: response.mods.filter((mod) => added.has(mod.file)),
      });
      return;
    }
    this.baseline = new Set(response.mods.map((mod) => mod.file));
    this.lastPollFailed = false;
    this.nextPollAt = Date.now() + POLL_EVERY_MS;
    this.dialogState.set({ ...dialog, phase: 'waiting' });
  }

  private onFailed(dialog: HubDialogState, error: unknown): void {
    this.installRequest = undefined;
    this.finishWaiting();
    // Il 401 lo gestisce l'interceptor, che riporta al login: qui non serve nessun avviso (R-02)
    if (error instanceof HttpErrorResponse && error.status === 401) {
      this.dialogState.set(null);
      return;
    }
    const api = readApiError(error);
    if (api !== null && NO_WAIT.has(api.code)) this.manage.clearWait();
    // Attesa già in corso per questo browser (pagina ricaricata): si riparte dal tempo del server
    if (api?.code === 'COOLDOWN' && api.retryAfterSec !== null) {
      this.manage.startWait(api.retryAfterSec);
    }
    this.dialogState.set({
      ...dialog,
      phase: 'failed',
      message: actionErrorMessage(error),
      notSent: api !== null && NOT_SENT.has(api.code),
    });
    // L'elenco che si ha davanti può non essere più quello vero: lo si rilegge subito, in silenzio
    if (api === null || !NO_RELOAD.has(api.code)) this.manage.load();
  }

  // --- Attesa -----------------------------------------------------------------------------------

  // Ogni secondo: aggiorna l'orologio del dialogo e, mentre si aspetta, rilegge l'elenco o si arrende
  private onTick(): void {
    const now = Date.now();
    this.now.set(now);
    const started = this.startedAt();
    if (this.dialogState()?.phase !== 'waiting' || started === null) return;
    if (now - started >= WAIT_LIMIT_MS) {
      this.giveUp();
      return;
    }
    if (this.pollRequest === undefined && now >= this.nextPollAt) this.poll();
  }

  private poll(): void {
    this.pollRequest = this.http
      .get<InstalledModsResponse>(INSTALLED_URL)
      .pipe(timeout(INSTALLED_TIMEOUT_MS))
      .subscribe({
        next: (response) => this.onPolled(response),
        error: (error: unknown) => {
          this.pollRequest = undefined;
          if (error instanceof HttpErrorResponse && error.status === 401) {
            this.finishWaiting();
            this.dialogState.set(null);
            return;
          }
          // Una rilettura che fallisce non ferma l'attesa: si riprova alla prossima
          this.lastPollFailed = true;
          this.nextPollAt = Date.now() + POLL_EVERY_MS;
        },
      });
  }

  private onPolled(response: InstalledModsResponse): void {
    this.pollRequest = undefined;
    const dialog = this.dialogState();
    if (dialog?.phase !== 'waiting') return;
    const added = response.mods.filter((mod) => !this.baseline.has(mod.file));
    if (added.length === 0) {
      this.lastPollFailed = false;
      this.nextPollAt = Date.now() + POLL_EVERY_MS;
      return;
    }
    this.manage.adoptList(response);
    this.finishWaiting();
    this.dialogState.set({ ...dialog, phase: 'done', added });
  }

  // Passati i 3 minuti: la mod non è comparsa. Non è un errore: il server può finire dopo (D-121)
  private giveUp(): void {
    const dialog = this.dialogState();
    const unchecked = this.lastPollFailed;
    this.finishWaiting();
    if (dialog !== null) this.dialogState.set({ ...dialog, phase: 'waited', unchecked });
  }

  private finishWaiting(): void {
    this.pollRequest?.unsubscribe();
    this.pollRequest = undefined;
    this.installRequest?.unsubscribe();
    this.installRequest = undefined;
    this.stopTick();
    this.startedAt.set(null);
  }

  private startTick(): void {
    this.tickTimer ??= setInterval(() => this.onTick(), TICK_MS);
  }

  private stopTick(): void {
    clearInterval(this.tickTimer);
    this.tickTimer = undefined;
  }

  // Quello che si dimentica con «Fine»
  private reset(): void {
    this.cancelAll();
    this.catalogState.set(null);
    this.catalogFailure.set(null);
    this.catalogPending.set(false);
    this.wantedCategory.set(null);
    this.dialogState.set(null);
    this.typed.set('');
    this.lastQuery = { category: 1, page: 1 };
  }

  private cancelAll(): void {
    this.catalogRequest?.unsubscribe();
    this.catalogRequest = undefined;
    this.finishWaiting();
  }
}
