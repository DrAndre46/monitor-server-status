import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Player, ServerState, StartSettings, StatusResponse } from '../../../shared/api-types';
import type { CommandDialogState } from '../core/command-store';
import {
  fakeCommandStore,
  provideFakeCommandStore,
  type FakeCommandStore,
} from '../core/command-store.testing';
import {
  ServerCommands,
  elapsedClock,
  playersSentence,
  saveSentence,
  settingRows,
  type LastSave,
} from './server-commands';

const START_SETTINGS: StartSettings = {
  slot: 1,
  mapName: 'Illschwang',
  isNewGame: false,
  language: 'Italiano',
  autoSaveMinutes: 20,
  pauseIfEmpty: true,
  crossplay: false,
};

const SERVER = { name: 'Partita', mapName: 'Mappa', version: '1.0', slotsUsed: 3, slotsTotal: 8 };

function player(name: string): Player {
  return { name, isAdmin: false, connectedMinutes: 10, vehicle: null };
}

// Stato finto come lo manderebbe /api/status; ogni test cambia solo ciò che gli serve
function status(state: ServerState, overrides: Partial<StatusResponse> = {}): StatusResponse {
  return {
    state,
    checkedAt: new Date(2026, 11, 7, 14, 41).toISOString(),
    server: SERVER,
    players: [],
    activeModCount: 10,
    ping: null,
    startup: null,
    runningSince: null,
    notes: [],
    commandsEnabled: true,
    ...overrides,
  };
}

// Ora locale del computer di prova, come in format.spec: i test non dipendono dal fuso. Giorni a due cifre
// per non dipendere da come l'ICU scrive «5/12» o «05/12». Di default dicembre 2026; `month` parte da 0
const at = (day: number, hour: number, minute: number, month = 11): string =>
  new Date(2026, month, day, hour, minute).toISOString();
const NOW = at(7, 15, 0);
// Oggi a quell'ora, nel fuso del computer: il componente confronta con l'orologio vero, e scrive il giorno
// solo se il salvataggio non è di oggi. Le date fisse di `at` valgono solo dove `NOW` si passa a mano
const today = (hour: number, minute: number): string => {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute).toISOString();
};

describe('playersSentence', () => {
  it('nessun giocatore', () => {
    expect(playersSentence('stop', [], 0)).toBe('Nessun giocatore online.');
    expect(playersSentence('restart', [], 0)).toBe('Nessun giocatore online.');
  });

  it('uno solo, con il nome; il riavvio dice che può rientrare', () => {
    expect(playersSentence('stop', ['Marco'], 1)).toBe(
      '1 giocatore online verrà disconnesso: Marco.',
    );
    expect(playersSentence('restart', ['Marco'], 1)).toBe(
      '1 giocatore online verrà disconnesso: Marco. Potrà rientrare quando la partita è di nuovo pronta.',
    );
  });

  it('più giocatori, con i nomi', () => {
    expect(playersSentence('stop', ['Marco', 'Luca', 'Sofia'], 3)).toBe(
      '3 giocatori online verranno disconnessi: Marco, Luca, Sofia.',
    );
    expect(playersSentence('restart', ['Marco', 'Luca'], 2)).toBe(
      '2 giocatori online verranno disconnessi: Marco, Luca. Potranno rientrare quando la partita è di nuovo pronta.',
    );
  });

  it('senza nomi nel feed vale il numero di slot occupati, senza inventare nomi', () => {
    expect(playersSentence('stop', [], 2)).toBe('2 giocatori online verranno disconnessi.');
    expect(playersSentence('stop', [], 1)).toBe('1 giocatore online verrà disconnesso.');
  });

  it('Avvia c’è solo a partita ferma: nessun giocatore, qualunque cosa dica il feed', () => {
    expect(playersSentence('start', [], 0)).toBe('Nessun giocatore online.');
    expect(playersSentence('start', ['Marco'], 1)).toBe('Nessun giocatore online.');
  });
});

describe('saveSentence', () => {
  const LOST = 'I progressi non salvati potrebbero andare persi.';

  it('salvataggio di oggi: dice l’ora e da quale analisi viene', () => {
    const lastSave: LastSave = { savedAt: at(7, 14, 30), analyzedAt: at(7, 14, 41) };

    expect(saveSentence(lastSave, NOW)).toBe(
      `Ultimo salvataggio alle 14:30 (da analisi del log delle 14:41). ${LOST}`,
    );
  });

  it('salvataggio di un altro giorno: dice anche il giorno, perché un’ora da sola inganna', () => {
    const lastSave: LastSave = { savedAt: at(25, 20, 41, 10), analyzedAt: at(7, 14, 41) };

    expect(saveSentence(lastSave, NOW)).toBe(
      `Ultimo salvataggio il 25/11 alle 20:41 (da analisi del log delle 14:41). ${LOST}`,
    );
  });

  it('analisi di un altro giorno: lo dice', () => {
    const lastSave: LastSave = { savedAt: at(25, 20, 41, 10), analyzedAt: at(30, 21, 0, 10) };

    expect(saveSentence(lastSave, NOW)).toBe(
      `Ultimo salvataggio il 25/11 alle 20:41 (da analisi del log del 30/11 alle 21:00). ${LOST}`,
    );
  });

  it('senza analisi il salvataggio non è noto e lo dice', () => {
    expect(saveSentence(null, NOW)).toBe(
      `Ultimo salvataggio non noto: serve un’analisi del log. ${LOST}`,
    );
  });

  it('un orario illeggibile vale come non noto', () => {
    expect(saveSentence({ savedAt: 'ieri', analyzedAt: at(7, 14, 41) }, NOW)).toContain('non noto');
  });

  it('senza l’avviso sui progressi (Avvia): non c’è nulla da perdere, la partita è ferma', () => {
    const lastSave: LastSave = { savedAt: at(7, 14, 30), analyzedAt: at(7, 14, 41) };

    expect(saveSentence(lastSave, NOW, false)).toBe(
      'Ultimo salvataggio alle 14:30 (da analisi del log delle 14:41).',
    );
    expect(saveSentence(null, NOW, false)).toBe(
      'Ultimo salvataggio non noto: serve un’analisi del log.',
    );
  });
});

describe('elapsedClock', () => {
  it.each([
    [0, '0:00'],
    [5, '0:05'],
    [40, '0:40'],
    [60, '1:00'],
    [179, '2:59'],
    [-3, '0:00'],
    [40.9, '0:40'],
  ])('%s s → %s', (seconds, expected) => {
    expect(elapsedClock(seconds)).toBe(expected);
  });
});

describe('settingRows', () => {
  it('salvataggio esistente: slot e mappa, lingua, salvataggio automatico, pausa, crossplay', () => {
    expect(settingRows(START_SETTINGS)).toEqual([
      { label: 'Salvataggio', value: 'Slot 1 · Illschwang' },
      { label: 'Lingua', value: 'Italiano' },
      { label: 'Salvataggio automatico', value: 'ogni 20 min' },
      { label: 'Pausa se vuota', value: 'subito' },
      { label: 'Crossplay', value: 'no' },
    ]);
  });

  it('slot vuoto: dice che è una partita nuova e con quale mappa', () => {
    const rows = settingRows({ ...START_SETTINGS, slot: 3, isNewGame: true });

    expect(rows[0]).toEqual({ label: 'Salvataggio', value: 'Slot 3 · partita nuova · Illschwang' });
  });

  it('mappa non letta: solo lo slot', () => {
    expect(settingRows({ ...START_SETTINGS, mapName: null })[0]?.value).toBe('Slot 1');
  });

  it('pausa «mai» e crossplay «sì»', () => {
    const rows = settingRows({ ...START_SETTINGS, pauseIfEmpty: false, crossplay: true });

    expect(rows.find((row) => row.label === 'Pausa se vuota')?.value).toBe('mai');
    expect(rows.find((row) => row.label === 'Crossplay')?.value).toBe('sì');
  });

  it('un valore di pausa che il sito non conosce non si inventa: la riga manca', () => {
    const rows = settingRows({ ...START_SETTINGS, pauseIfEmpty: null });

    expect(rows.map((row) => row.label)).not.toContain('Pausa se vuota');
  });
});

describe('ServerCommands', () => {
  let store: FakeCommandStore;

  beforeEach(() => {
    store = fakeCommandStore();
    TestBed.configureTestingModule({ providers: [provideFakeCommandStore(store)] });
    // jsdom non implementa showModal() e close() di <dialog>: li si imita come fa il browser
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false;
    };
  });

  async function render(
    value: StatusResponse,
    stale = false,
    lastSave: LastSave | null = null,
  ): Promise<HTMLElement> {
    const fixture = TestBed.createComponent(ServerCommands);
    fixture.componentRef.setInput('status', value);
    fixture.componentRef.setInput('stale', stale);
    fixture.componentRef.setInput('lastSave', lastSave);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }

  const buttons = (element: HTMLElement): HTMLButtonElement[] =>
    Array.from(element.querySelectorAll<HTMLButtonElement>('.commands button'));
  const label = (button: HTMLButtonElement): string => button.textContent?.trim() ?? '';
  const isOff = (button: HTMLButtonElement): boolean =>
    button.getAttribute('aria-disabled') === 'true';

  describe('pulsanti (tabella di R-44)', () => {
    it('ci sono Riavvia e Ferma, in questo ordine, con Ferma in rosso', async () => {
      const found = buttons(await render(status('IN_GIOCO')));

      expect(found.map(label)).toEqual(['Riavvia', 'Ferma']);
      expect(found[1]?.classList.contains('danger')).toBe(true);
      expect(found[0]?.classList.contains('danger')).toBe(false);
    });

    it.each([['IN_GIOCO'], ['IN_ATTESA']] as const)('%s: Riavvia e Ferma accesi', async (state) => {
      const found = buttons(await render(status(state)));

      expect(found.map(isOff)).toEqual([false, false]);
    });

    // D-114: dove lo stato non ammette nessun comando i pulsanti non ci sono, non sono spenti per sempre.
    // Al loro posto un testo dice perché
    it.each([
      ['IN_AVVIO', 'La partita si sta avviando: nessun comando disponibile.'],
      ['IRRAGGIUNGIBILE', 'Il server non risponde: nessun comando disponibile.'],
    ] as const)('%s: nessun pulsante, e il testo dice perché', async (state, reason) => {
      const element = await render(status(state));

      expect(buttons(element)).toEqual([]);
      expect(element.querySelector('.buttons')).toBeNull();
      expect(element.querySelector('.note')?.textContent?.trim()).toBe(reason);
      // La scheda c'è comunque, così si sa dove stanno i comandi
      expect(element.querySelector('.commands h3')?.textContent?.trim()).toBe(
        'Comandi della partita',
      );
    });

    it('fuori da Production, con uno stato senza comandi, resta solo il testo dello stato', async () => {
      const element = await render(status('IN_AVVIO', { commandsEnabled: false }));

      expect(buttons(element)).toEqual([]);
      expect(element.querySelector('.note')?.textContent?.trim()).toBe(
        'La partita si sta avviando: nessun comando disponibile.',
      );
    });

    it('un pulsante acceso apre la conferma giusta', async () => {
      const [restart, stop] = buttons(await render(status('IN_GIOCO')));

      restart?.click();
      stop?.click();

      expect(store.ask.mock.calls).toEqual([['restart'], ['stop']]);
    });

    it('un pulsante spento non fa nulla ma resta raggiungibile con Tab (D-89)', async () => {
      const found = buttons(await render(status('IN_GIOCO', { commandsEnabled: false })));

      expect(found.length).toBe(2);
      for (const button of found) {
        button.click();
        expect(button.disabled).toBe(false);
      }
      expect(store.ask).not.toHaveBeenCalled();
    });

    it('fuori da Production i pulsanti sono spenti e un testo dice perché', async () => {
      const element = await render(status('IN_GIOCO', { commandsEnabled: false }));

      expect(buttons(element).map(isOff)).toEqual([true, true]);
      expect(element.querySelector('.note')?.textContent?.trim()).toBe(
        'I comandi funzionano solo sul sito in produzione.',
      );
      expect(buttons(element)[0]?.getAttribute('aria-describedby')).toBe('server-commands-note');
      expect(element.querySelector('#server-commands-note')).not.toBeNull();
    });

    it('con un dato vecchio i pulsanti sono spenti e un testo dice perché (P-09)', async () => {
      const element = await render(status('IN_GIOCO'), true);

      expect(buttons(element).map(isOff)).toEqual([true, true]);
      expect(element.querySelector('.note')?.textContent?.trim()).toBe(
        'Nessun comando su dati non aggiornati.',
      );
    });

    it('a pulsanti accesi non c’è nessuna nota in più', async () => {
      for (const state of ['IN_GIOCO', 'IN_ATTESA'] as const) {
        const element = await render(status(state));

        expect(element.querySelector('.note')).toBeNull();
        expect(buttons(element)[0]?.hasAttribute('aria-describedby')).toBe(false);
      }
    });

    it('dopo un comando riuscito i pulsanti restano spenti finché lo stato non cambia (D-114)', async () => {
      store.holding.set(true);
      const element = await render(status('IN_GIOCO'));

      expect(buttons(element).map(label)).toEqual(['Riavvia', 'Ferma']);
      expect(buttons(element).map(isOff)).toEqual([true, true]);
      expect(element.querySelector('.note')?.textContent?.trim()).toBe(
        'Comando inviato: i pulsanti si riaccendono quando lo stato cambia.',
      );
    });

    it('con il dato vecchio vale il testo del dato vecchio, non quello dell’attesa', async () => {
      store.holding.set(true);
      const element = await render(status('IN_GIOCO'), true);

      expect(element.querySelector('.note')?.textContent?.trim()).toBe(
        'Nessun comando su dati non aggiornati.',
      );
    });

    describe('Avvia (T-50, 1A)', () => {
      it('a partita ferma c’è solo Avvia: pieno, con l’icona play e acceso', async () => {
        const found = buttons(await render(status('FERMA')));

        expect(found.map(label)).toEqual(['Avvia']);
        expect(found[0]?.classList.contains('btn-primary')).toBe(true);
        expect(found[0]?.classList.contains('danger')).toBe(false);
        expect(isOff(found[0] as HTMLButtonElement)).toBe(false);
        expect(found[0]?.querySelector('svg')?.getAttribute('data-icon')).toBe('play');
      });

      it('Ferma e Riavvia restano a contorno', async () => {
        const found = buttons(await render(status('IN_GIOCO')));

        expect(found.some((button) => button.classList.contains('btn-primary'))).toBe(false);
      });

      it('una nota dice con quali impostazioni parte', async () => {
        const element = await render(status('FERMA'));

        expect(element.querySelector('.note')?.textContent?.trim()).toBe(
          'La partita è ferma. Parte con le impostazioni già salvate su GIANTS.',
        );
        expect(buttons(element)[0]?.getAttribute('aria-describedby')).toBe('server-commands-note');
      });

      it('il pulsante acceso apre la conferma di Avvia', async () => {
        const [start] = buttons(await render(status('FERMA')));

        start?.click();

        expect(store.ask.mock.calls).toEqual([['start']]);
      });

      it('fuori da Production Avvia è spento e il motivo sostituisce la nota', async () => {
        const element = await render(status('FERMA', { commandsEnabled: false }));

        expect(buttons(element).map(isOff)).toEqual([true]);
        expect(element.querySelector('.note')?.textContent?.trim()).toBe(
          'I comandi funzionano solo sul sito in produzione.',
        );
        buttons(element)[0]?.click();
        expect(store.ask).not.toHaveBeenCalled();
      });

      it('con un dato vecchio Avvia è spento', async () => {
        const element = await render(status('FERMA'), true);

        expect(buttons(element).map(isOff)).toEqual([true]);
        expect(element.querySelector('.note')?.textContent?.trim()).toBe(
          'Nessun comando su dati non aggiornati.',
        );
      });

      it('durante l’attesa di 60 s mostra i secondi, come gli altri comandi', async () => {
        store.cooldownSec.set(20);
        const found = buttons(await render(status('FERMA')));

        expect(found.map(label)).toEqual(['Avvia · 20 s']);
        expect(found[0]?.getAttribute('aria-label')).toBe('Avvia: disponibile tra 20 s');
        expect(isOff(found[0] as HTMLButtonElement)).toBe(true);
      });

      it('dopo Avvia compare il riquadro «Avvio richiesto» con il tempo (3B) e la nota sparisce', async () => {
        store.holding.set(true);
        store.pending.set({ command: 'start', elapsedSec: 40 });
        const element = await render(status('FERMA'));

        expect(buttons(element).map(isOff)).toEqual([true]);
        expect(element.querySelector('.requested-title')?.textContent?.trim()).toBe(
          'Avvio richiesto 0:40 fa',
        );
        expect(element.querySelector('.requested .note')?.textContent?.trim()).toBe(
          'Di solito l’avvio dura circa 3 minuti. La pagina si aggiorna da sola.',
        );
        expect(element.querySelector('#server-commands-note')).toBeNull();
        expect(element.querySelector('.requested .spinner')?.getAttribute('aria-hidden')).toBe(
          'true',
        );
      });

      it('il tempo del riquadro segue lo store', async () => {
        store.holding.set(true);
        store.pending.set({ command: 'start', elapsedSec: 5 });
        const fixture = TestBed.createComponent(ServerCommands);
        fixture.componentRef.setInput('status', status('FERMA'));
        fixture.componentRef.setInput('stale', false);
        await fixture.whenStable();
        const element = fixture.nativeElement as HTMLElement;
        expect(element.querySelector('.requested-title')?.textContent?.trim()).toBe(
          'Avvio richiesto 0:05 fa',
        );

        store.pending.set({ command: 'start', elapsedSec: 125 });
        await fixture.whenStable();

        expect(element.querySelector('.requested-title')?.textContent?.trim()).toBe(
          'Avvio richiesto 2:05 fa',
        );
      });

      it('dopo Ferma o Riavvia nessun riquadro: resta la nota di prima', async () => {
        store.holding.set(true);
        store.pending.set({ command: 'stop', elapsedSec: 40 });
        const element = await render(status('IN_GIOCO'));

        expect(element.querySelector('.requested')).toBeNull();
        expect(element.querySelector('.note')?.textContent?.trim()).toBe(
          'Comando inviato: i pulsanti si riaccendono quando lo stato cambia.',
        );
      });

      it('senza comando in attesa il riquadro non c’è', async () => {
        const element = await render(status('FERMA'));

        expect(element.querySelector('.requested')).toBeNull();
      });
    });

    it('comunica allo store lo stato mostrato, a ogni aggiornamento', async () => {
      const fixture = TestBed.createComponent(ServerCommands);
      fixture.componentRef.setInput('status', status('IN_GIOCO'));
      fixture.componentRef.setInput('stale', false);
      await fixture.whenStable();
      fixture.componentRef.setInput('status', status('FERMA'));
      await fixture.whenStable();

      expect(store.observeState.mock.calls).toEqual([['IN_GIOCO'], ['FERMA']]);
    });

    it('durante l’attesa di 60 s i pulsanti sono spenti e mostrano i secondi', async () => {
      store.cooldownSec.set(54);
      const found = buttons(await render(status('IN_GIOCO')));

      expect(found.map(label)).toEqual(['Riavvia · 54 s', 'Ferma · 54 s']);
      expect(found.map(isOff)).toEqual([true, true]);
      expect(found[0]?.getAttribute('aria-label')).toBe('Riavvia: disponibile tra 54 s');
      expect(found[1]?.getAttribute('aria-label')).toBe('Ferma: disponibile tra 54 s');
    });

    it('a pulsanti accesi il nome per gli screen reader è il testo visibile', async () => {
      const found = buttons(await render(status('IN_GIOCO')));

      expect(found.every((button) => !button.hasAttribute('aria-label'))).toBe(true);
    });

    it('con il dialogo aperto i pulsanti sono spenti', async () => {
      store.dialog.set({
        command: 'stop',
        phase: 'confirm',
        settings: null,
        message: null,
        notSent: false,
      });
      const found = buttons(await render(status('IN_GIOCO')));

      expect(found.map(isOff)).toEqual([true, true]);
    });
  });

  describe('dialogo', () => {
    function open(state: Partial<CommandDialogState> & Pick<CommandDialogState, 'phase'>) {
      store.dialog.set({
        command: 'stop',
        settings: null,
        message: null,
        notSent: false,
        ...state,
      });
    }
    const dialog = (element: HTMLElement): HTMLDialogElement =>
      element.querySelector('dialog') as HTMLDialogElement;
    const text = (element: Element | null): string =>
      element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    // Il corpo del dialogo è fatto di paragrafi: si leggono separati da uno spazio, come li vede chi legge
    const body = (element: HTMLElement): string =>
      Array.from(dialog(element).querySelectorAll('.body p'))
        .map((paragraph) => text(paragraph))
        .join(' ');
    const actions = (element: HTMLElement): string[] =>
      Array.from(dialog(element).querySelectorAll('.actions button')).map((b) => text(b));

    it('chiuso se lo store non ha nessun dialogo', async () => {
      const element = await render(status('IN_GIOCO'));

      expect(dialog(element).open).toBe(false);
      expect(dialog(element).textContent?.trim()).toBe('');
    });

    it('Ferma con giocatori: frasi con i nomi e l’ultimo salvataggio', async () => {
      open({ phase: 'confirm' });
      const element = await render(
        status('IN_GIOCO', { players: [player('Marco'), player('Luca'), player('Sofia')] }),
        false,
        { savedAt: today(14, 30), analyzedAt: today(14, 41) },
      );

      expect(dialog(element).open).toBe(true);
      expect(text(dialog(element).querySelector('h2'))).toBe('Fermare la partita?');
      expect(body(element)).toBe(
        '3 giocatori online verranno disconnessi: Marco, Luca, Sofia. Ultimo salvataggio alle 14:30 (da analisi del log delle 14:41). I progressi non salvati potrebbero andare persi.',
      );
      expect(actions(element)).toEqual(['Annulla', 'Ferma la partita']);
    });

    it('Riavvia senza giocatori e senza analisi: dice che il salvataggio non è noto', async () => {
      open({ command: 'restart', phase: 'confirm' });
      const element = await render(status('IN_ATTESA', { server: { ...SERVER, slotsUsed: 0 } }));

      expect(text(dialog(element).querySelector('h2'))).toBe('Riavviare la partita?');
      expect(body(element)).toBe(
        'Nessun giocatore online. Ultimo salvataggio non noto: serve un’analisi del log. I progressi non salvati potrebbero andare persi.',
      );
      expect(actions(element)).toEqual(['Annulla', 'Riavvia la partita']);
    });

    it('un nome di giocatore con codice HTML si mostra come testo', async () => {
      open({ phase: 'confirm' });
      const element = await render(status('IN_GIOCO', { players: [player('<b>x</b>')] }));

      expect(dialog(element).querySelector('.body b')).toBeNull();
      expect(body(element)).toContain('<b>x</b>');
    });

    it('«Annulla» chiude, «Ferma la partita» conferma', async () => {
      open({ phase: 'confirm' });
      const element = await render(status('IN_GIOCO'));
      const [cancel, confirm] = Array.from(
        dialog(element).querySelectorAll<HTMLButtonElement>('.actions button'),
      );

      cancel?.click();
      expect(store.dismiss).toHaveBeenCalledTimes(1);
      expect(store.confirm).not.toHaveBeenCalled();

      confirm?.click();
      expect(store.confirm).toHaveBeenCalledTimes(1);
    });

    it('«Annulla» è il pulsante che prende il focus: l’azione sicura', async () => {
      open({ phase: 'confirm' });
      const element = await render(status('IN_GIOCO'));

      const cancel = dialog(element).querySelector('.actions button');
      expect(cancel?.hasAttribute('data-autofocus')).toBe(true);
      expect(dialog(element).querySelectorAll('[data-autofocus]').length).toBe(1);
    });

    describe('Avvia (T-50, 2B)', () => {
      const confirmButton = (element: HTMLElement): HTMLButtonElement =>
        dialog(element).querySelectorAll<HTMLButtonElement>(
          '.actions button',
        )[1] as HTMLButtonElement;

      it('lettura in corso: titolo con accento, «Leggo le impostazioni» e Avvia spento', async () => {
        open({ command: 'start', phase: 'confirm', settings: { phase: 'loading' } });
        const element = await render(status('FERMA'));

        expect(text(dialog(element).querySelector('h2'))).toBe('Avviare la partita?');
        expect(dialog(element).querySelector('.head')?.classList.contains('ok')).toBe(true);
        expect(body(element)).toBe(
          'Nessun giocatore online. Ultimo salvataggio non noto: serve un’analisi del log. Leggo le impostazioni da GIANTS…',
        );
        expect(actions(element)).toEqual(['Annulla', 'Avvia la partita']);
        expect(confirmButton(element).getAttribute('aria-disabled')).toBe('true');
      });

      it('impostazioni lette: frasi, riepilogo e Avvia acceso e pieno', async () => {
        open({
          command: 'start',
          phase: 'confirm',
          settings: { phase: 'loaded', value: START_SETTINGS },
        });
        const element = await render(status('FERMA'), false, {
          savedAt: today(14, 30),
          analyzedAt: today(14, 42),
        });

        expect(body(element)).toBe(
          'Nessun giocatore online. Ultimo salvataggio alle 14:30 (da analisi del log delle 14:42). Impostazioni lette ora da GIANTS L’avvio dura di solito circa 3 minuti.',
        );
        const rows = Array.from(dialog(element).querySelectorAll('.setting')).map(
          (row) => `${text(row.querySelector('dt'))} ${text(row.querySelector('dd'))}`,
        );
        expect(rows).toEqual([
          'Salvataggio Slot 1 · Illschwang',
          'Lingua Italiano',
          'Salvataggio automatico ogni 20 min',
          'Pausa se vuota subito',
          'Crossplay no',
        ]);
        const confirm = confirmButton(element);
        expect(confirm.hasAttribute('aria-disabled')).toBe(false);
        expect(confirm.classList.contains('btn-primary')).toBe(true);
        expect(confirm.classList.contains('filled-danger')).toBe(false);
      });

      it('non dice che i progressi non salvati andranno persi: la partita è ferma', async () => {
        open({
          command: 'start',
          phase: 'confirm',
          settings: { phase: 'loaded', value: START_SETTINGS },
        });
        const element = await render(status('FERMA'));

        expect(body(element)).not.toContain('persi');
      });

      it('un testo della pagina con codice HTML si mostra come testo', async () => {
        open({
          command: 'start',
          phase: 'confirm',
          settings: {
            phase: 'loaded',
            value: { ...START_SETTINGS, language: '<b>x</b>', mapName: '<i>y</i>' },
          },
        });
        const element = await render(status('FERMA'));

        expect(dialog(element).querySelector('.settings b, .settings i')).toBeNull();
        expect(text(dialog(element).querySelector('.settings'))).toContain('<b>x</b>');
      });

      it('lettura fallita: il motivo, «Nessun comando è stato inviato» e Avvia spento', async () => {
        open({
          command: 'start',
          phase: 'confirm',
          settings: {
            phase: 'error',
            message: 'La pagina del server non ha le impostazioni attese.',
          },
        });
        const element = await render(status('FERMA'));

        expect(body(element)).toBe(
          'Nessun giocatore online. Ultimo salvataggio non noto: serve un’analisi del log. La pagina del server non ha le impostazioni attese. Nessun comando è stato inviato.',
        );
        expect(dialog(element).querySelector('.settings')).toBeNull();
        expect(confirmButton(element).getAttribute('aria-disabled')).toBe('true');
      });

      it('con Avvia spento il clic non conferma (lo fermerebbe anche lo store)', async () => {
        open({ command: 'start', phase: 'confirm', settings: { phase: 'loading' } });
        const element = await render(status('FERMA'));

        confirmButton(element).click();

        // Il pulsante spento resta raggiungibile con Tab (D-89): il clic arriva allo store, che lo ignora
        expect(store.confirm).toHaveBeenCalledTimes(1);
        expect(confirmButton(element).disabled).toBe(false);
      });

      it('Ferma e Riavvia non hanno nessun riepilogo e il pulsante rosso', async () => {
        open({ phase: 'confirm' });
        const element = await render(status('IN_GIOCO'));

        expect(dialog(element).querySelector('.settings')).toBeNull();
        expect(confirmButton(element).classList.contains('filled-danger')).toBe(true);
        expect(confirmButton(element).classList.contains('btn-primary')).toBe(false);
        expect(confirmButton(element).hasAttribute('aria-disabled')).toBe(false);
      });

      it('in invio: titolo di Avvia con accento e nessun pulsante', async () => {
        open({ command: 'start', phase: 'sending' });
        const element = await render(status('FERMA'));

        expect(text(dialog(element).querySelector('h2'))).toBe('Avviare la partita?');
        expect(dialog(element).querySelector('.head')?.classList.contains('ok')).toBe(true);
        expect(actions(element)).toEqual([]);
      });

      it('riuscito: «Comando inviato» con la frase di Avvia', async () => {
        open({ command: 'start', phase: 'done' });
        const element = await render(status('FERMA'));

        expect(text(dialog(element).querySelector('h2'))).toBe('Comando inviato');
        expect(body(element)).toBe(
          'La partita si sta avviando. Lo stato nella pagina si aggiorna da solo entro un paio di minuti.',
        );
        expect(actions(element)).toEqual(['Chiudi']);
      });

      it('Ferma e Riavvia hanno il titolo rosso', async () => {
        open({ phase: 'confirm' });
        const element = await render(status('IN_GIOCO'));

        expect(dialog(element).querySelector('.head')?.classList.contains('ok')).toBe(false);
      });
    });

    it('in invio: avanzamento, nessun pulsante, «Non chiudere la pagina»', async () => {
      open({ phase: 'sending' });
      const element = await render(status('IN_GIOCO'));

      expect(text(dialog(element).querySelector('h2'))).toBe('Fermare la partita?');
      expect(body(element)).toBe('Invio del comando… Non chiudere la pagina.');
      expect(dialog(element).querySelector('.spinner')?.getAttribute('aria-hidden')).toBe('true');
      expect(actions(element)).toEqual([]);
    });

    it.each([
      ['stop', 'La partita si sta fermando.'],
      ['restart', 'La partita si sta riavviando.'],
    ] as const)('%s riuscito: «Comando inviato» e «Chiudi»', async (command, sentence) => {
      open({ command, phase: 'done' });
      const element = await render(status('IN_GIOCO'));

      expect(text(dialog(element).querySelector('h2'))).toBe('Comando inviato');
      expect(body(element)).toBe(
        `${sentence} Lo stato nella pagina si aggiorna da solo entro un paio di minuti.`,
      );
      expect(actions(element)).toEqual(['Chiudi']);
    });

    it('errore con comando non inviato e attesa: messaggio, «Nessun comando è stato inviato», tempo', async () => {
      store.cooldownSec.set(42);
      open({
        phase: 'failed',
        message: 'Accesso al pannello del server rifiutato.',
        notSent: true,
      });
      const element = await render(status('IN_GIOCO'));

      expect(text(dialog(element).querySelector('h2'))).toBe('Comando non riuscito');
      expect(body(element)).toBe(
        'Accesso al pannello del server rifiutato. Nessun comando è stato inviato. Non riprovo da solo: potrai riprovare tra 42 secondi.',
      );
      expect(actions(element)).toEqual(['Chiudi']);
    });

    it('errore dopo cui non si sa se il comando è partito: non dice che non è stato inviato', async () => {
      open({ phase: 'failed', message: 'Il server non ha confermato il comando.', notSent: false });
      const element = await render(status('IN_GIOCO'));

      expect(body(element)).toBe('Il server non ha confermato il comando.');
    });

    it('«Chiudi» a esito arrivato chiude il dialogo', async () => {
      open({ phase: 'done' });
      const element = await render(status('IN_GIOCO'));

      dialog(element).querySelector<HTMLButtonElement>('.actions button')?.click();

      expect(store.dismiss).toHaveBeenCalledTimes(1);
    });

    it('Esc non chiude di scatto: passa dallo store', async () => {
      open({ phase: 'confirm' });
      const element = await render(status('IN_GIOCO'));
      const cancel = new Event('cancel', { cancelable: true });

      dialog(element).dispatchEvent(cancel);

      expect(cancel.defaultPrevented).toBe(true);
      expect(store.dismiss).toHaveBeenCalledTimes(1);
      expect(dialog(element).open).toBe(true);
    });

    it('si chiude quando lo store non ha più il dialogo', async () => {
      open({ phase: 'confirm' });
      const fixture = TestBed.createComponent(ServerCommands);
      fixture.componentRef.setInput('status', status('IN_GIOCO'));
      fixture.componentRef.setInput('stale', false);
      await fixture.whenStable();
      const element = fixture.nativeElement as HTMLElement;
      expect(dialog(element).open).toBe(true);

      store.dialog.set(null);
      await fixture.whenStable();

      expect(dialog(element).open).toBe(false);
    });

    it('il dialogo è modale e ha titolo e descrizione per gli screen reader', async () => {
      open({ phase: 'confirm' });
      const element = await render(status('IN_GIOCO'));
      const found = dialog(element);

      expect(found.getAttribute('aria-labelledby')).toBe('command-dialog-title');
      expect(found.getAttribute('aria-describedby')).toBe('command-dialog-body');
      expect(found.querySelector('#command-dialog-title')).not.toBeNull();
      expect(found.querySelector('#command-dialog-body')?.getAttribute('aria-live')).toBe('polite');
    });
  });
});
