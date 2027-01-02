import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  untracked,
  viewChild,
} from '@angular/core';
import { MOD_UPLOAD_BUDGET_SEC } from '../../../shared/commands';
import { ModManageStore } from '../core/mod-manage-store';
import type { UploadPhase } from '../core/mod-upload-flow';
import { nameProblemText, sizeProblemText } from '../core/mod-upload';
import { formatSize } from '../shared/format';
import { Icon, type IconName } from '../shared/icon';

/** Un controllo prima di caricare: passa o dice cosa non va. L'icona e il testo dicono lo stesso del colore (P-08). */
export interface UploadCheck {
  readonly id: 'name' | 'size' | 'stopped';
  readonly ok: boolean;
  readonly text: string;
}

interface UploadView {
  readonly phase: UploadPhase;
  readonly title: string;
  readonly icon: IconName;
  /** `ok` = colore dell'accento; `danger` = colore d'errore. */
  readonly tone: 'ok' | 'danger';
}

/** Il titolo e l'icona di ogni schermata del dialogo. */
export function uploadView(phase: UploadPhase, fileName: string): UploadView {
  switch (phase) {
    case 'confirm':
      return { phase, title: 'Carica uno zip sul server', icon: 'upload', tone: 'ok' };
    case 'uploading':
    case 'sending':
      return { phase, title: `Carico ${fileName}`, icon: 'upload', tone: 'ok' };
    case 'done':
      return { phase, title: 'Fatto', icon: 'check', tone: 'ok' };
    case 'failed':
      return { phase, title: 'Caricamento non riuscito', icon: 'alert', tone: 'danger' };
  }
}

/**
 * Dialogo «Carica zip» (R-46, D-128, D-129; 02-design.md §6.5, proposta A): centrato come quello delle altre azioni
 * sulle mod (ModManageDialog) e aperto fino all'esito. Conferma con tre controlli → fase 1 «Caricato sul sito» con
 * la percentuale vera → fase 2 «Invio a GIANTS» con i secondi trascorsi → fatto o errore. Durante le due fasi non ha
 * pulsanti né si chiude con Esc: la risposta non si può perdere. Lo stato sta nel ModManageStore.
 */
@Component({
  selector: 'app-mod-upload-dialog',
  imports: [Icon],
  templateUrl: './mod-upload-dialog.html',
  styleUrl: './mod-upload-dialog.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModUploadDialog {
  private readonly store = inject(ModManageStore);
  private readonly injector = inject(Injector);

  /** Vero se in questo momento la partita risulta ferma e il dato è fresco; altrimenti il terzo controllo non passa. */
  readonly stopped = input.required<boolean>();

  protected readonly state = this.store.upload;
  protected readonly sendingSec = this.store.sendingSec;
  protected readonly cooldownSec = this.store.cooldownSec;
  protected readonly budgetSec = MOD_UPLOAD_BUDGET_SEC;

  protected readonly view = computed<UploadView | null>(() => {
    const state = this.state();
    return state === null ? null : uploadView(state.phase, state.fileName);
  });

  protected readonly size = computed(() => {
    const state = this.state();
    return state === null ? '' : formatSize(state.size);
  });

  /** «84 MB in 9 s», dopo la fase 1. */
  protected readonly uploaded = computed(() => {
    const seconds = this.state()?.uploadedSec ?? null;
    return seconds === null ? this.size() : `${this.size()} in ${seconds} s`;
  });

  /** I tre controlli della schermata di conferma (D-129). */
  protected readonly checks = computed<readonly UploadCheck[]>(() => {
    const state = this.state();
    if (state === null) return [];
    const { nameProblem, sizeProblem } = state;
    return [
      {
        id: 'name',
        ok: nameProblem === null,
        text: nameProblem === null ? 'Nome ammesso e libero' : nameProblemText(nameProblem),
      },
      {
        id: 'size',
        ok: sizeProblem === null,
        text: sizeProblem === null ? 'Peso sotto il limite di 1 GB' : sizeProblemText(sizeProblem),
      },
      {
        id: 'stopped',
        ok: this.stopped(),
        text: this.stopped()
          ? 'Partita ferma: nessun giocatore online'
          : 'La partita non risulta ferma: il sito rifiuterà il caricamento.',
      },
    ];
  });

  /** «Carica» è spento finché un controllo non passa. Resta raggiungibile con Tab (aria-disabled), come gli altri. */
  protected readonly blocked = computed(() => this.checks().some((check) => !check.ok));

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    // Il dialogo nativo segue lo store: si apre quando c'è uno stato e si chiude quando sparisce
    effect(() => {
      const open = this.state() !== null;
      const element = this.dialog().nativeElement;
      untracked(() => {
        if (open && !element.open) element.showModal();
        else if (!open && element.open) element.close();
      });
    });
    // A ogni cambio di schermata il focus va al pulsante giusto: la schermata precedente è sparita
    effect(() => {
      if (this.state()?.phase === undefined) return;
      afterNextRender(() => this.focusFirst(), { injector: this.injector });
    });
  }

  protected confirm(): void {
    if (!this.blocked()) this.store.confirmUpload();
  }

  protected close(): void {
    this.store.dismissUpload();
  }

  // Esc non chiude di scatto: passa dallo store, che lo ignora durante il caricamento
  protected onCancel(event: Event): void {
    event.preventDefault();
    this.store.dismissUpload();
  }

  private focusFirst(): void {
    const element = this.dialog().nativeElement;
    // Conferma: «Annulla» (l'azione sicura). Esito: «Chiudi». Caricamento: il dialogo stesso, senza pulsanti
    const target = element.querySelector<HTMLElement>('[data-autofocus]') ?? element;
    target.focus();
  }
}
