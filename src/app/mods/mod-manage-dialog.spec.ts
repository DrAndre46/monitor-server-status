import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ManageDialogState } from '../core/mod-manage-store';
import {
  fakeModManageStore,
  installedMod,
  provideFakeModManageStore,
  type FakeModManageStore,
} from '../core/mod-manage-store.testing';
import { ModManageDialog, dialogTitle, doneText, savegameWarning } from './mod-manage-dialog';

const HOUSE = installedMod('FS25_House.zip', { title: 'Casa Rossa' });
const SILVER = installedMod('FS25_Silver.zip', { title: 'Argento', active: false });

function state(overrides: Partial<ManageDialogState> = {}): ManageDialogState {
  return {
    action: 'deactivate',
    phase: 'confirm',
    mods: [HOUSE],
    inSavegame: [],
    savegameKnown: true,
    message: null,
    notSent: false,
    ...overrides,
  };
}

describe('testi del dialogo', () => {
  it('il titolo dice l’azione e quante mod; Elimina ne tocca una sola', () => {
    expect(dialogTitle('activate', 1)).toBe('Attivare 1 mod?');
    expect(dialogTitle('activate', 3)).toBe('Attivare 3 mod?');
    expect(dialogTitle('deactivate', 2)).toBe('Disattivare 2 mod?');
    expect(dialogTitle('delete', 1)).toBe('Eliminare la mod?');
  });

  it('l’esito dice che l’elenco è stato riletto da GIANTS', () => {
    expect(doneText('activate', 1)).toContain('1 mod attivata');
    expect(doneText('activate', 4)).toContain('4 mod attivate');
    expect(doneText('deactivate', 2)).toContain('2 mod disattivate');
    expect(doneText('delete', 1)).toBe(
      'Mod eliminata dal server. L’elenco è stato riletto da GIANTS.',
    );
    expect(doneText('activate', 2)).toContain('L’elenco è stato riletto da GIANTS');
  });

  it('attivare non toglie nulla alla partita: nessun avviso', () => {
    expect(savegameWarning('activate', 2)).toBeNull();
  });

  it('nessuna mod del salvataggio: nessun avviso', () => {
    expect(savegameWarning('deactivate', 0)).toBeNull();
    expect(savegameWarning('delete', 0)).toBeNull();
  });

  it('disattivare o eliminare mod del salvataggio dice cosa sparisce dalla partita', () => {
    expect(savegameWarning('deactivate', 1)).toBe(
      'Il salvataggio usa questa mod. Se la disattivi, i veicoli e gli oggetti che la usano spariscono dalla partita.',
    );
    expect(savegameWarning('deactivate', 3)).toBe(
      'Il salvataggio usa 3 di queste mod. Se le disattivi, i veicoli e gli oggetti che le usano spariscono dalla partita.',
    );
    expect(savegameWarning('delete', 1)).toContain('Se la elimini');
  });
});

describe('ModManageDialog', () => {
  let store: FakeModManageStore;

  beforeEach(() => {
    store = fakeModManageStore();
    TestBed.configureTestingModule({ providers: [provideFakeModManageStore(store)] });
    // jsdom non implementa showModal() e close() di <dialog>: li si imita come fa il browser
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false;
    };
  });

  async function render(stopped = true): Promise<ComponentFixture<ModManageDialog>> {
    const fixture = TestBed.createComponent(ModManageDialog);
    fixture.componentRef.setInput('stopped', stopped);
    await fixture.whenStable();
    return fixture;
  }

  const root = (fixture: ComponentFixture<ModManageDialog>): HTMLElement =>
    fixture.nativeElement as HTMLElement;
  const dialog = (fixture: ComponentFixture<ModManageDialog>): HTMLDialogElement =>
    root(fixture).querySelector('dialog') as HTMLDialogElement;
  const body = (fixture: ComponentFixture<ModManageDialog>): string =>
    root(fixture).querySelector('.body')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const buttons = (fixture: ComponentFixture<ModManageDialog>): string[] =>
    Array.from(root(fixture).querySelectorAll('.actions button')).map(
      (button) => button.textContent?.trim() ?? '',
    );
  const button = (fixture: ComponentFixture<ModManageDialog>, label: string): HTMLButtonElement => {
    const found = Array.from(root(fixture).querySelectorAll<HTMLButtonElement>('button')).find(
      (candidate) => candidate.textContent?.trim() === label,
    );
    if (found === undefined) throw new Error(`pulsante ${label} mancante`);
    return found;
  };
  const title = (fixture: ComponentFixture<ModManageDialog>): string =>
    root(fixture).querySelector('h2')?.textContent?.trim() ?? '';

  it('senza stato il dialogo è chiuso e vuoto', async () => {
    const fixture = await render();

    expect(dialog(fixture).open).toBe(false);
    expect(root(fixture).querySelector('h2')).toBeNull();
  });

  describe('conferma (3A)', () => {
    it('si apre con titolo, mod e la frase sui giocatori; il focus va ad «Annulla»', async () => {
      store.dialog.set(state({ action: 'deactivate', mods: [HOUSE] }));
      const fixture = await render();

      expect(dialog(fixture).open).toBe(true);
      expect(title(fixture)).toBe('Disattivare 1 mod?');
      expect(body(fixture)).toContain('Casa Rossa');
      expect(body(fixture)).toContain('FS25_House.zip');
      expect(body(fixture)).toContain('Nessun giocatore online: la partita è ferma.');
      expect(body(fixture)).toContain('Dopo la conferma rileggo l’elenco da GIANTS');
      expect(buttons(fixture)).toEqual(['Annulla', 'Disattiva']);
      expect(document.activeElement?.textContent?.trim()).toBe('Annulla');
    });

    it('se la partita non risulta più ferma lo dice, invece di dire che lo è', async () => {
      store.dialog.set(state());
      const fixture = await render(false);

      expect(body(fixture)).not.toContain('la partita è ferma');
      expect(body(fixture)).toContain(
        'La partita non risulta ferma: il sito rifiuterà la modifica.',
      );
    });

    it('le mod del salvataggio sono evidenziate, con il nome e l’avviso', async () => {
      store.dialog.set(state({ inSavegame: [HOUSE] }));
      const fixture = await render();

      const warning = root(fixture).querySelector('.warning');
      expect(warning?.textContent).toContain('Il salvataggio usa questa mod');
      expect(warning?.textContent).toContain(
        'i veicoli e gli oggetti che la usano spariscono dalla partita',
      );
      expect(warning?.querySelector('li')?.textContent).toBe('FS25_House.zip');
    });

    it('Attiva non ha avvisi sul salvataggio, nemmeno se non è stato letto', async () => {
      store.dialog.set(
        state({ action: 'activate', mods: [SILVER], inSavegame: [], savegameKnown: false }),
      );
      const fixture = await render();

      expect(root(fixture).querySelector('.warning')).toBeNull();
      expect(body(fixture)).not.toContain('salvataggio');
      expect(buttons(fixture)).toEqual(['Annulla', 'Attiva']);
    });

    it('con il salvataggio non letto dice che non sa se le mod servono alla partita (P-09)', async () => {
      store.dialog.set(state({ savegameKnown: false }));
      const fixture = await render();

      expect(root(fixture).querySelector('.warning')).toBeNull();
      expect(body(fixture)).toContain(
        'Non so se il salvataggio usa queste mod: non è stato letto.',
      );
    });

    it('Elimina: pulsante pieno rosso e dice che il file non si recupera', async () => {
      store.dialog.set(state({ action: 'delete', mods: [SILVER] }));
      const fixture = await render();

      expect(title(fixture)).toBe('Eliminare la mod?');
      expect(body(fixture)).toContain('Il file sparisce dal server e non si può recuperare.');
      const remove = button(fixture, 'Elimina');
      expect(remove.classList.contains('filled-danger')).toBe(true);
    });

    it('Attiva e Disattiva hanno il pulsante dell’accento, non rosso', async () => {
      store.dialog.set(state({ action: 'activate', mods: [SILVER] }));
      const fixture = await render();

      const confirm = button(fixture, 'Attiva');
      expect(confirm.classList.contains('btn-primary')).toBe(true);
      expect(confirm.classList.contains('filled-danger')).toBe(false);
    });

    it('«Attiva», «Annulla» e Esc passano dallo store', async () => {
      store.dialog.set(state({ action: 'activate', mods: [SILVER] }));
      const fixture = await render();

      button(fixture, 'Attiva').click();
      expect(store.confirm).toHaveBeenCalledOnce();

      button(fixture, 'Annulla').click();
      expect(store.dismiss).toHaveBeenCalledOnce();

      const escape = new Event('cancel', { cancelable: true });
      dialog(fixture).dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(true);
      expect(store.dismiss).toHaveBeenCalledTimes(2);
    });
  });

  describe('invio, esito ed errore', () => {
    it('durante l’invio dice di non chiudere la pagina e non ha pulsanti', async () => {
      store.dialog.set(state({ phase: 'sending' }));
      const fixture = await render();

      expect(body(fixture)).toContain('Invio a GIANTS e controllo dell’esito');
      expect(body(fixture)).toContain('Non chiudere la pagina.');
      expect(buttons(fixture)).toEqual([]);
    });

    it('a fatto dice cosa è successo e si chiude con «Chiudi»', async () => {
      store.dialog.set(state({ phase: 'done', action: 'activate', mods: [SILVER] }));
      const fixture = await render();

      expect(title(fixture)).toBe('Fatto');
      expect(body(fixture)).toContain('1 mod attivata');
      expect(buttons(fixture)).toEqual(['Chiudi']);
      button(fixture, 'Chiudi').click();
      expect(store.dismiss).toHaveBeenCalledOnce();
    });

    it('un errore mostra il messaggio e, se si sa, che nulla è partito', async () => {
      store.dialog.set(
        state({ phase: 'failed', message: 'Le mod si cambiano a partita ferma.', notSent: true }),
      );
      const fixture = await render();

      expect(title(fixture)).toBe('Modifica non riuscita');
      expect(body(fixture)).toContain('Le mod si cambiano a partita ferma.');
      expect(body(fixture)).toContain('Nessuna modifica è stata inviata.');
    });

    it('un errore senza certezza non dice che nulla è partito, e mostra l’attesa', async () => {
      store.cooldownSec.set(42);
      store.dialog.set(
        state({ phase: 'failed', message: 'GIANTS non ha risposto.', notSent: false }),
      );
      const fixture = await render();

      expect(body(fixture)).not.toContain('Nessuna modifica è stata inviata.');
      expect(body(fixture)).toContain('Non riprovo da solo: potrai riprovare tra 42 secondi.');
    });

    it('quando lo stato sparisce il dialogo si chiude', async () => {
      store.dialog.set(state());
      const fixture = await render();
      expect(dialog(fixture).open).toBe(true);

      store.dialog.set(null);
      await fixture.whenStable();

      expect(dialog(fixture).open).toBe(false);
    });
  });
});
