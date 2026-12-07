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
import type { ServerState, StatusResponse } from '../../../shared/api-types';
import { isCommandAllowed } from '../../../shared/commands';
import { CommandStore, type DialogCommand } from '../core/command-store';
import { formatTime, formatTimeOnDay } from './format';
import { Icon, type IconName } from './icon';

/** Ultimo salvataggio letto dall'analisi del log, con l'ora dell'analisi che lo dà (P-09). */
export interface LastSave {
  readonly savedAt: string;
  readonly analyzedAt: string;
}

interface CommandView {
  readonly command: DialogCommand;
  readonly label: string;
  readonly icon: IconName;
  /** Nome per gli screen reader durante l'attesa; null = basta il testo visibile. */
  readonly accessibleName: string | null;
  /** Spento solo per un motivo che passa (ambiente, dato vecchio, attesa): quelli che lo stato non ammette non si mostrano. */
  readonly enabled: boolean;
}

interface DialogView {
  readonly phase: 'confirm' | 'sending' | 'done' | 'failed';
  readonly title: string;
  readonly icon: IconName;
  /** Esito riuscito = colore dell'accento; il resto = colore d'errore. L'icona dice già lo stesso (P-08). */
  readonly tone: 'ok' | 'danger';
  readonly confirmLabel: string;
  readonly doneText: string;
}

const COMMANDS: readonly { command: DialogCommand; label: string; icon: IconName }[] = [
  { command: 'restart', label: 'Riavvia', icon: 'refresh' },
  { command: 'stop', label: 'Ferma', icon: 'stop' },
];

const TEXTS: Readonly<Record<DialogCommand, { question: string; confirm: string; done: string }>> =
  {
    stop: {
      question: 'Fermare la partita?',
      confirm: 'Ferma la partita',
      done: 'La partita si sta fermando. Lo stato nella pagina si aggiorna da solo entro un paio di minuti.',
    },
    restart: {
      question: 'Riavviare la partita?',
      confirm: 'Riavvia la partita',
      done: 'La partita si sta riavviando. Lo stato nella pagina si aggiorna da solo entro un paio di minuti.',
    },
  };

// Negli stati in cui nessun comando è ammesso (tabella di R-44) i pulsanti non si mostrano: sarebbero spenti
// per sempre, e un pulsante che non si può accendere è solo rumore (D-114). Al loro posto il motivo
function noCommandsText(state: ServerState): string {
  switch (state) {
    case 'FERMA':
      return 'La partita è ferma: nessun comando disponibile.';
    case 'IN_AVVIO':
      return 'La partita si sta avviando: nessun comando disponibile.';
    case 'IRRAGGIUNGIBILE':
      return 'Il server non risponde: nessun comando disponibile.';
    case 'IN_ATTESA':
    case 'IN_GIOCO':
      return 'Nessun comando disponibile.';
  }
}

/** Frase sui giocatori online, con i nomi se il feed li dà (R-44, D-111). */
export function playersSentence(
  command: DialogCommand,
  names: readonly string[],
  slotsUsed: number,
): string {
  const count = names.length > 0 ? names.length : slotsUsed;
  if (count === 0) return 'Nessun giocatore online.';
  const who = names.length > 0 ? `: ${names.join(', ')}` : '';
  const one = count === 1;
  const main = one
    ? `1 giocatore online verrà disconnesso${who}.`
    : `${count} giocatori online verranno disconnessi${who}.`;
  if (command === 'stop') return main;
  return `${main} ${one ? 'Potrà' : 'Potranno'} rientrare quando la partita è di nuovo pronta.`;
}

// «alle 14:30» se è oggi, «il 12/11 alle 20:41» altrimenti: un'ora senza il giorno inganna (P-09)
function clock(
  iso: string,
  nowIso: string,
  same: 'alle' | 'delle',
  other: 'il' | 'del',
): string | null {
  const time = formatTimeOnDay(iso, nowIso);
  if (time === null) return null;
  if (formatTime(iso) === time) return `${same} ${time}`;
  const [dayMonth, hour] = time.split(' ');
  return `${other} ${dayMonth} alle ${hour}`;
}

/** Frase sull'ultimo salvataggio: dice sempre da quale analisi viene, o che non è noto (R-44, P-09). */
export function saveSentence(lastSave: LastSave | null, nowIso: string): string {
  const lost = 'I progressi non salvati potrebbero andare persi.';
  const saved = lastSave === null ? null : clock(lastSave.savedAt, nowIso, 'alle', 'il');
  const analyzed = lastSave === null ? null : clock(lastSave.analyzedAt, nowIso, 'delle', 'del');
  if (saved === null || analyzed === null) {
    return `Ultimo salvataggio non noto: serve un’analisi del log. ${lost}`;
  }
  return `Ultimo salvataggio ${saved} (da analisi del log ${analyzed}). ${lost}`;
}

/**
 * Pulsanti «Riavvia» e «Ferma» della scheda Stato e il dialogo di conferma (R-44, D-111, D-112,
 * 02-design.md §6.5). I pulsanti si accendono solo se il server li ammette (tabella di R-44, la stessa del
 * controllo lato server), il dato è fresco e non c'è un'attesa in corso. Il dialogo resta aperto
 * fino all'esito (3A): conferma → invio → fatto o errore.
 */
@Component({
  selector: 'app-server-commands',
  imports: [Icon],
  templateUrl: './server-commands.html',
  styleUrl: './server-commands.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ServerCommands {
  private readonly store = inject(CommandStore);
  private readonly injector = inject(Injector);

  readonly status = input.required<StatusResponse>();
  /** Vero se l'ultima richiesta di stato è fallita: il dato è vecchio (R-05, P-09). */
  readonly stale = input.required<boolean>();
  readonly lastSave = input<LastSave | null>(null);

  protected readonly dialogState = this.store.dialog;
  protected readonly cooldownSec = this.store.cooldownSec;
  protected readonly holding = this.store.holding;

  // Solo i comandi che lo stato ammette (R-44); quelli spenti per un motivo che passa si mostrano spenti
  protected readonly commands = computed<readonly CommandView[]>(() => {
    const status = this.status();
    const seconds = this.cooldownSec();
    const enabled =
      status.commandsEnabled &&
      !this.stale() &&
      seconds === 0 &&
      !this.holding() &&
      this.dialogState() === null;
    return COMMANDS.filter(({ command }) => isCommandAllowed(status.state, command)).map(
      ({ command, label, icon }) => ({
        command,
        icon,
        label: seconds > 0 ? `${label} · ${seconds} s` : label,
        accessibleName: seconds > 0 ? `${label}: disponibile tra ${seconds} s` : null,
        enabled,
      }),
    );
  });

  // Il motivo, sotto i pulsanti o al posto loro: stato che non ammette comandi, ambiente, dato vecchio o
  // attesa dello stato nuovo dopo un comando. Il conto alla rovescia dei 60 s è già nel testo dei pulsanti
  protected readonly note = computed(() => {
    const status = this.status();
    if (this.commands().length === 0) return noCommandsText(status.state);
    if (!status.commandsEnabled) return 'I comandi funzionano solo sul sito in produzione.';
    if (this.stale()) return 'Nessun comando su dati non aggiornati.';
    if (this.holding()) return 'Comando inviato: i pulsanti si riaccendono quando lo stato cambia.';
    return null;
  });

  protected readonly view = computed<DialogView | null>(() => {
    const dialog = this.dialogState();
    if (dialog === null) return null;
    const { question, confirm, done } = TEXTS[dialog.command];
    const base = { phase: dialog.phase, confirmLabel: confirm, doneText: done };
    switch (dialog.phase) {
      case 'done':
        return { ...base, title: 'Comando inviato', icon: 'check', tone: 'ok' };
      case 'failed':
        return { ...base, title: 'Comando non riuscito', icon: 'alert', tone: 'danger' };
      case 'confirm':
      case 'sending':
        return {
          ...base,
          title: question,
          icon: dialog.command === 'stop' ? 'stop' : 'refresh',
          tone: 'danger',
        };
    }
  });

  protected readonly summary = computed(() => {
    const dialog = this.dialogState();
    if (dialog?.phase !== 'confirm') return null;
    const status = this.status();
    const names = status.players.map((player) => player.name);
    return {
      players: playersSentence(dialog.command, names, status.server?.slotsUsed ?? 0),
      save: saveSentence(this.lastSave(), new Date().toISOString()),
    };
  });

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    // Lo store aspetta che lo stato cambi dopo un comando: gli si dice quale stato c'è a ogni aggiornamento
    effect(() => this.store.observeState(this.status().state));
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

  protected ask(view: CommandView): void {
    if (view.enabled) this.store.ask(view.command);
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
