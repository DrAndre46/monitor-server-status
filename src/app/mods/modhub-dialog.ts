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
import { modHubInputMessage } from '../../../shared/commands';
import { ModHubStore, WAIT_LIMIT_MS, type HubPhase } from '../core/modhub-store';
import { Icon, type IconName } from '../shared/icon';
import {
  doneHint,
  doneText,
  formatElapsed,
  installingName,
  requiresText,
  waitedText,
  WAITED_HINT,
} from './modhub-view';

/** Dove cercare una mod per nome: il catalogo di GIANTS non ha una ricerca (D-120). */
export const MODHUB_SEARCH_URL = 'https://www.farming-simulator.com/mods.php?title=fs2025';

interface HubView {
  readonly title: string;
  readonly icon: IconName;
  /** `ok` = colore dell'accento; `warn` = in attesa o da controllare; `danger` = errore. L'icona dice già lo stesso (P-08). */
  readonly tone: 'ok' | 'warn' | 'danger';
}

const VIEWS: Readonly<Record<HubPhase, HubView>> = {
  link: { title: 'Da link o numero', icon: 'link', tone: 'ok' },
  confirm: { title: 'Installare la mod?', icon: 'download', tone: 'ok' },
  sending: { title: 'Installazione in corso', icon: 'download', tone: 'ok' },
  waiting: { title: 'Installazione in corso', icon: 'download', tone: 'ok' },
  done: { title: 'Fatto', icon: 'check', tone: 'ok' },
  waited: { title: 'Non è ancora arrivata', icon: 'alert', tone: 'warn' },
  failed: { title: 'Installazione non riuscita', icon: 'alert', tone: 'danger' },
};

/**
 * Dialogo di «Installa da ModHub» (R-45, D-120, D-121; scelte 2B 3A): un solo dialogo centrato, aperto dal clic su
 * «Installa» fino all'esito. «Da link» ha il campo che riconosce numero e link; dal catalogo c'è la conferma con
 * titolo, file, autore, versione, peso e «Richiede: …». Poi invio, attesa fino a 3 minuti con «Smetti di aspettare»,
 * e «Fatto», «Non è ancora arrivata» (non è un errore) o l'errore. Lo stato sta nel ModHubStore.
 */
@Component({
  selector: 'app-mod-hub-dialog',
  imports: [Icon],
  templateUrl: './modhub-dialog.html',
  styleUrls: ['./mod-manage-dialog.css', './modhub-dialog.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModHubDialog {
  private readonly store = inject(ModHubStore);
  private readonly injector = inject(Injector);

  /** Vero se in questo momento la partita risulta ferma e il dato è fresco; altrimenti il dialogo lo dice. */
  readonly stopped = input.required<boolean>();

  protected readonly state = this.store.dialog;
  protected readonly linkText = this.store.linkText;
  protected readonly searchUrl = MODHUB_SEARCH_URL;
  protected readonly limitMinutes = WAIT_LIMIT_MS / 60_000;

  protected readonly view = computed<HubView | null>(() => {
    const state = this.state();
    return state === null ? null : VIEWS[state.phase];
  });

  /** Cosa si è riconosciuto nel campo (3C): il numero, il motivo per cui non va, o nulla se è vuoto. */
  protected readonly link = computed(() => {
    const input = this.store.linkInput();
    if (input.ok) return { id: input.id, problem: null };
    return {
      id: null,
      problem: input.problem === 'EMPTY' ? null : modHubInputMessage(input.problem),
    };
  });

  /** «Installa» del dialogo «Da link» si accende solo con un numero riconosciuto e la partita ferma. */
  protected readonly canInstall = computed(() => {
    const state = this.state();
    if (state === null) return false;
    return this.stopped() && (state.phase === 'confirm' || this.link().id !== null);
  });

  protected readonly requires = computed(() => requiresText(this.state()?.entry?.deps ?? []));
  protected readonly name = computed(() => {
    const state = this.state();
    return state === null ? '' : installingName(state.entry, state.id);
  });
  protected readonly elapsed = computed(() => formatElapsed(this.store.elapsedSec()));
  protected readonly done = computed(() => doneText(this.state()?.added ?? []));
  protected readonly doneHint = computed(() => doneHint(this.state()?.added ?? []));
  protected readonly waited = computed(() =>
    waitedText(this.name(), this.state()?.unchecked ?? false),
  );
  protected readonly waitedHint = WAITED_HINT;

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

  protected setLink(event: Event): void {
    this.store.setLinkText(event.target instanceof HTMLInputElement ? event.target.value : '');
  }

  protected install(): void {
    if (this.canInstall()) this.store.confirm();
  }

  protected close(): void {
    this.store.dismiss();
  }

  protected stopWaiting(): void {
    this.store.stopWaiting();
  }

  protected refresh(): void {
    this.store.refreshList();
  }

  // Esc non chiude di scatto: passa dallo store, che lo ignora durante l'invio e l'attesa
  protected onCancel(event: Event): void {
    event.preventDefault();
    this.store.dismiss();
  }

  private focusFirst(): void {
    const element = this.dialog().nativeElement;
    // «Da link»: il campo. Conferma: «Annulla» (l'azione sicura). Attesa: «Smetti di aspettare». Esito: «Chiudi»
    const target = element.querySelector<HTMLElement>('[data-autofocus]') ?? element;
    target.focus();
  }
}
