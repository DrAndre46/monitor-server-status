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
import {
  ModManageStore,
  type ManageAction,
  type ManageDialogState,
} from '../core/mod-manage-store';
import { Icon, type IconName } from '../shared/icon';

interface DialogView {
  readonly phase: ManageDialogState['phase'];
  readonly title: string;
  readonly icon: IconName;
  /** `ok` = colore dell'accento; `danger` = colore d'errore: Elimina e gli errori. L'icona dice già lo stesso (P-08). */
  readonly tone: 'ok' | 'danger';
  readonly confirmLabel: string;
}

const ICONS: Readonly<Record<ManageAction, IconName>> = {
  activate: 'check',
  deactivate: 'close',
  delete: 'trash',
};

/** «Attivare 3 mod?», «Disattivare 1 mod?», «Eliminare la mod?» (scelta 3A). */
export function dialogTitle(action: ManageAction, count: number): string {
  if (action === 'delete') return 'Eliminare la mod?';
  const verb = action === 'activate' ? 'Attivare' : 'Disattivare';
  return `${verb} ${count} mod?`;
}

function confirmLabel(action: ManageAction): string {
  switch (action) {
    case 'activate':
      return 'Attiva';
    case 'deactivate':
      return 'Disattiva';
    case 'delete':
      return 'Elimina';
  }
}

/** L'esito riuscito: dice che l'elenco è stato riletto da GIANTS e cosa significa a partita ferma. */
export function doneText(action: ManageAction, count: number): string {
  const one = count === 1;
  switch (action) {
    case 'activate':
      return `${one ? '1 mod attivata' : `${count} mod attivate`}. L’elenco è stato riletto da GIANTS: vale dal prossimo avvio della partita.`;
    case 'deactivate':
      return `${one ? '1 mod disattivata' : `${count} mod disattivate`}. L’elenco è stato riletto da GIANTS: vale dal prossimo avvio della partita.`;
    case 'delete':
      return 'Mod eliminata dal server. L’elenco è stato riletto da GIANTS.';
  }
}

/** Cosa succede alle mod del salvataggio se si tolgono dalla partita: cose che spariscono (R-45, P-09). */
export function savegameWarning(action: ManageAction, count: number): string | null {
  if (action === 'activate' || count === 0) return null;
  const one = count === 1;
  const what = action === 'delete' ? 'la elimini' : one ? 'la disattivi' : 'le disattivi';
  return `Il salvataggio ${one ? 'usa questa mod' : `usa ${count} di queste mod`}. Se ${what}, i veicoli e gli oggetti che ${one ? 'la usano' : 'le usano'} spariscono dalla partita.`;
}

/**
 * Dialogo di conferma delle azioni sulle mod (R-45, D-109, scelta 3A; 02-design.md §6.5): come quello dei comandi
 * del server, centrato e aperto fino all'esito, con le schermate conferma → invio → fatto o errore. Nella conferma
 * elenca le mod, dice se la partita è ferma ed evidenzia quelle che il salvataggio usa; Elimina ha il pulsante
 * pieno rosso e dice che il file non si recupera. Lo stato sta nel ModManageStore.
 */
@Component({
  selector: 'app-mod-manage-dialog',
  imports: [Icon],
  templateUrl: './mod-manage-dialog.html',
  styleUrl: './mod-manage-dialog.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModManageDialog {
  private readonly store = inject(ModManageStore);
  private readonly injector = inject(Injector);

  /** Vero se in questo momento la partita risulta ferma e il dato è fresco; altrimenti il dialogo lo dice. */
  readonly stopped = input.required<boolean>();

  protected readonly dialogState = this.store.dialog;
  protected readonly cooldownSec = this.store.cooldownSec;

  protected readonly view = computed<DialogView | null>(() => {
    const dialog = this.dialogState();
    if (dialog === null) return null;
    switch (dialog.phase) {
      case 'done':
        return {
          phase: dialog.phase,
          title: 'Fatto',
          icon: 'check',
          tone: 'ok',
          confirmLabel: '',
        };
      case 'failed':
        return {
          phase: dialog.phase,
          title: 'Modifica non riuscita',
          icon: 'alert',
          tone: 'danger',
          confirmLabel: '',
        };
      case 'confirm':
      case 'sending':
        return {
          phase: dialog.phase,
          title: dialogTitle(dialog.action, dialog.mods.length),
          icon: ICONS[dialog.action],
          // Elimina non si annulla: rosso. Attiva e Disattiva si rifanno al contrario, accento
          tone: dialog.action === 'delete' ? 'danger' : 'ok',
          confirmLabel: confirmLabel(dialog.action),
        };
    }
  });

  protected readonly warning = computed(() => {
    const dialog = this.dialogState();
    if (dialog === null) return null;
    return savegameWarning(dialog.action, dialog.inSavegame.length);
  });

  /** I nomi tecnici delle mod che il salvataggio usa, per il riquadro d'avviso. */
  protected readonly savegameNames = computed(() =>
    (this.dialogState()?.inSavegame ?? []).map((mod) => mod.file),
  );

  protected readonly done = computed(() => {
    const dialog = this.dialogState();
    return dialog === null ? null : doneText(dialog.action, dialog.mods.length);
  });

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    // Il dialogo nativo segue lo store: si apre quando c'è uno stato e si chiude quando sparisce
    effect(() => {
      const open = this.dialogState() !== null;
      const element = this.dialog().nativeElement;
      untracked(() => {
        if (open && !element.open) element.showModal();
        else if (!open && element.open) element.close();
      });
    });
    // A ogni cambio di schermata il focus va al pulsante giusto: la schermata precedente è sparita
    effect(() => {
      if (this.dialogState()?.phase === undefined) return;
      afterNextRender(() => this.focusFirst(), { injector: this.injector });
    });
  }

  protected confirm(): void {
    this.store.confirm();
  }

  protected close(): void {
    this.store.dismiss();
  }

  // Esc non chiude di scatto: passa dallo store, che lo ignora durante l'invio
  protected onCancel(event: Event): void {
    event.preventDefault();
    this.store.dismiss();
  }

  private focusFirst(): void {
    const element = this.dialog().nativeElement;
    // Conferma: «Annulla» (l'azione sicura). Esito: «Chiudi». Invio: il dialogo stesso, senza pulsanti
    const target = element.querySelector<HTMLElement>('[data-autofocus]') ?? element;
    target.focus();
  }
}
