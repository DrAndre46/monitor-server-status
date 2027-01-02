import { HttpErrorResponse, type HttpClient } from '@angular/common/http';
import { computed, signal, type Signal } from '@angular/core';
import { timeout, type Subscription } from 'rxjs';
import type { InstalledMod, ModsActionResponse } from '../../../shared/api-types';
import { modUploadPathname } from '../../../shared/commands';
import { readApiError, type ApiFailure } from './api-error';
import type { BlobUploader } from './blob-upload';
import {
  BLOB_ERROR,
  NOT_SENT,
  NO_RELOAD,
  NO_WAIT,
  tokenErrorMessage,
  uploadErrorMessage,
} from './mod-manage-errors';
import { nameProblem, sizeProblem, type NameProblem, type SizeProblem } from './mod-upload';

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

const UPLOAD_TOKEN_URL = '/api/mods/upload-token';
const UPLOAD_FORWARD_URL = '/api/mods/upload-forward';

/** Il token per caricare è una richiesta piccola: oltre questo tempo si rinuncia. */
export const UPLOAD_TOKEN_TIMEOUT_MS = 30_000;

/**
 * L'inoltro a GIANTS dura fino a 260 s sul server, più la rilettura dell'elenco: la funzione ne ha 300 (D-128).
 * Si aspetta quel tempo più un po' di margine, meglio di dire «non ha risposto» prima della risposta vera.
 */
export const UPLOAD_FORWARD_TIMEOUT_MS = 310_000;

const TICK_MS = 1000;

/** Ciò che il caricamento usa di «Gestisci»: elenco, attesa di 60 s e orologio sono uno solo per tutte le azioni. */
export interface UploadHost {
  /** L'orologio, aggiornato ogni secondo dopo `startTick`. */
  readonly now: Signal<number>;
  /** Le mod dell'elenco se si può iniziare ora; null senza elenco, con un dialogo aperto o durante un'attesa. */
  modsIfIdle(): readonly InstalledMod[] | null;
  /** Mette l'elenco che il server ha riletto da GIANTS. */
  replaceList(response: ModsActionResponse): void;
  /** Rilegge l'elenco da GIANTS, in silenzio. */
  reload(): void;
  /** Apre l'attesa: `sec` se il server dice quanto manca, altrimenti i 60 s interi. */
  startCooldown(sec?: number): void;
  startTick(): void;
}

/**
 * «Carica zip» (R-46, D-128, D-129; 02-design.md §6.5): il dialogo, il caricamento sul Blob privato e l'inoltro a
 * GIANTS. Lo crea e lo espone ModManageStore, perché un caricamento e un'azione sulle mod si escludono a vicenda.
 */
export class ModUploadFlow {
  private readonly current = signal<UploadDialogState | null>(null);
  // Il file scelto e le richieste in corso: i File non stanno nei signal
  private file: File | null = null;
  private abort: AbortController | undefined;
  private tokenRequest: Subscription | undefined;
  private forwardRequest: Subscription | undefined;

  /** Il dialogo «Carica zip»; null = chiuso. */
  readonly state = this.current.asReadonly();
  /** Vero dal clic su «Carica» alla risposta: la pagina non si chiude e non si tocca altro. */
  readonly running = computed(() => {
    const phase = this.current()?.phase;
    return phase === 'uploading' || phase === 'sending';
  });
  /** Secondi dall'inizio dell'invio a GIANTS (fase 2); 0 se non è iniziato. */
  readonly sendingSec = computed(() => {
    const since = this.current()?.sendingSince ?? null;
    return since === null ? 0 : Math.max(0, Math.floor((this.host.now() - since) / TICK_MS));
  });

  constructor(
    private readonly http: HttpClient,
    private readonly putOnBlob: BlobUploader,
    private readonly host: UploadHost,
  ) {}

  /** Store distrutto: la risposta di una richiesta in corso non serve più a nessuno. */
  destroy(): void {
    this.tokenRequest?.unsubscribe();
    this.forwardRequest?.unsubscribe();
    this.abort?.abort();
  }

  /**
   * Il file scelto con il selettore: apre il dialogo con i controlli (nome ammesso e libero, peso entro il limite).
   * Non fa nulla senza elenco, con un altro dialogo aperto, durante l'attesa di 60 s o mentre l'elenco si rilegge.
   */
  pick(file: File): void {
    const mods = this.host.modsIfIdle();
    if (mods === null) return;
    this.file = file;
    this.current.set({
      phase: 'confirm',
      fileName: file.name,
      size: file.size,
      nameProblem: nameProblem(file.name, mods),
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
  confirm(): void {
    const state = this.current();
    const file = this.file;
    if (state?.phase !== 'confirm' || file === null) return;
    if (state.nameProblem !== null || state.sizeProblem !== null) return;
    this.current.set({ ...state, phase: 'uploading', percent: 0 });
    const pathname = modUploadPathname(crypto.randomUUID(), state.fileName);
    const startedAt = Date.now();
    this.abort = new AbortController();
    const event = {
      type: 'blob.generate-client-token',
      payload: { pathname, clientPayload: null, multipart: true },
    };
    this.tokenRequest = this.http
      .post<{ clientToken: string }>(UPLOAD_TOKEN_URL, event)
      .pipe(timeout(UPLOAD_TOKEN_TIMEOUT_MS))
      .subscribe({
        next: ({ clientToken }) => void this.putBlob(file, pathname, clientToken, startedAt),
        error: (error: unknown) => this.fail(error, tokenErrorMessage(error), true),
      });
  }

  /** Chiude il dialogo, ma non durante il caricamento: la risposta non si può perdere. */
  dismiss(): void {
    if (this.running()) return;
    this.current.set(null);
    this.file = null;
  }

  // Fase 1: il file va a Vercel Blob a pezzi; la percentuale è quella vera della libreria
  private async putBlob(
    file: File,
    pathname: string,
    clientToken: string,
    startedAt: number,
  ): Promise<void> {
    const signal = this.abort?.signal;
    if (signal === undefined) return;
    try {
      await this.putOnBlob({
        pathname,
        file,
        clientToken,
        signal,
        onProgress: (percent) => this.setPercent(percent),
      });
    } catch (error) {
      // Pagina chiusa o store distrutto: nessuno aspetta più una risposta
      if (!signal.aborted) this.fail(error, BLOB_ERROR, true);
      return;
    }
    if (!signal.aborted) this.forward(pathname, Math.round((Date.now() - startedAt) / TICK_MS));
  }

  private setPercent(percent: number): void {
    const clamped = Math.min(100, Math.max(0, Math.round(percent)));
    this.current.update((state) =>
      state?.phase === 'uploading' ? { ...state, percent: clamped } : state,
    );
  }

  // Fase 2: il sito legge il Blob e lo manda a GIANTS; l'orologio gira per i secondi trascorsi
  private forward(pathname: string, uploadedSec: number): void {
    this.current.update((state) =>
      state === null
        ? state
        : { ...state, phase: 'sending', percent: 100, uploadedSec, sendingSince: Date.now() },
    );
    this.host.startTick();
    this.forwardRequest = this.http
      .post<ModsActionResponse>(UPLOAD_FORWARD_URL, { pathname })
      .pipe(timeout(UPLOAD_FORWARD_TIMEOUT_MS))
      .subscribe({
        next: (response) => this.succeed(response),
        error: (error: unknown) => this.fail(error, uploadErrorMessage(error), false),
      });
  }

  private succeed(response: ModsActionResponse): void {
    this.forwardRequest = undefined;
    this.host.replaceList(response);
    // Il server apre l'attesa di 60 s alla risposta: da qui si conta anche qui
    this.host.startCooldown();
    this.current.update((state) =>
      state === null ? state : { ...state, phase: 'done', message: null, notSent: false },
    );
  }

  /** `beforeSend`: l'errore viene dal token o dal Blob, quindi a GIANTS non è partito nulla. */
  private fail(error: unknown, message: string, beforeSend: boolean): void {
    this.tokenRequest = undefined;
    this.forwardRequest = undefined;
    // Il 401 lo gestisce l'interceptor, che riporta al login: qui non serve nessun avviso (R-02)
    if (error instanceof HttpErrorResponse && error.status === 401) {
      this.current.set(null);
      this.file = null;
      return;
    }
    const api = readApiError(error);
    if (!beforeSend) this.waitAfter(api);
    this.current.update((state) =>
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
    if (!beforeSend && (api === null || !NO_RELOAD.has(api.code))) this.host.reload();
  }

  // Il server apre l'attesa di 60 s solo se è arrivato a GIANTS; con un errore di altro genere non c'è attesa
  private waitAfter(api: ApiFailure | null): void {
    if (api?.code === 'COOLDOWN' && api.retryAfterSec !== null) {
      this.host.startCooldown(api.retryAfterSec);
    } else if (api === null || !NO_WAIT.has(api.code)) {
      this.host.startCooldown();
    }
  }
}
