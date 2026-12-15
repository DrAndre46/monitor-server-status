import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { HubDialogState } from '../core/modhub-store';
import { installedMod } from '../core/mod-manage-store.testing';
import {
  fakeModHubStore,
  hubEntry,
  provideFakeModHubStore,
  type FakeModHubStore,
} from '../core/modhub-store.testing';
import { MODHUB_SEARCH_URL, ModHubDialog } from './modhub-dialog';

const ENTRY = hubEntry('7', { title: 'Trattore finto', version: '2.1.0.0', author: 'Mario' });
const NEW_MOD = installedMod('FS25_Finta7.zip', { active: false, title: 'Trattore finto' });

function state(overrides: Partial<HubDialogState> = {}): HubDialogState {
  return {
    phase: 'confirm',
    entry: ENTRY,
    id: '7',
    added: [],
    message: null,
    notSent: false,
    unchecked: false,
    ...overrides,
  };
}

describe('ModHubDialog', () => {
  let store: FakeModHubStore;

  beforeEach(() => {
    store = fakeModHubStore();
    TestBed.configureTestingModule({ providers: [provideFakeModHubStore(store)] });
    // jsdom non implementa showModal() e close() di <dialog>: li si imita come fa il browser
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false;
    };
  });

  async function render(stopped = true): Promise<ComponentFixture<ModHubDialog>> {
    const fixture = TestBed.createComponent(ModHubDialog);
    fixture.componentRef.setInput('stopped', stopped);
    await fixture.whenStable();
    return fixture;
  }

  const root = (fixture: ComponentFixture<ModHubDialog>): HTMLElement =>
    fixture.nativeElement as HTMLElement;
  const dialog = (fixture: ComponentFixture<ModHubDialog>): HTMLDialogElement =>
    root(fixture).querySelector('dialog') as HTMLDialogElement;
  const body = (fixture: ComponentFixture<ModHubDialog>): string =>
    root(fixture).querySelector('.body')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const buttons = (fixture: ComponentFixture<ModHubDialog>): string[] =>
    Array.from(root(fixture).querySelectorAll('.actions button')).map(
      (button) => button.textContent?.trim() ?? '',
    );
  const button = (fixture: ComponentFixture<ModHubDialog>, label: string): HTMLButtonElement => {
    const found = Array.from(root(fixture).querySelectorAll<HTMLButtonElement>('button')).find(
      (candidate) => candidate.textContent?.trim() === label,
    );
    if (found === undefined) throw new Error(`pulsante ${label} mancante`);
    return found;
  };
  const title = (fixture: ComponentFixture<ModHubDialog>): string =>
    root(fixture).querySelector('h2')?.textContent?.trim() ?? '';

  it('senza stato il dialogo è chiuso e vuoto', async () => {
    const fixture = await render();

    expect(dialog(fixture).open).toBe(false);
    expect(root(fixture).querySelector('h2')).toBeNull();
  });

  describe('conferma dal catalogo (3A)', () => {
    it('mostra titolo, file, autore, versione e peso, la frase sui giocatori; il focus va ad «Annulla»', async () => {
      store.dialog.set(state());
      const fixture = await render();

      expect(dialog(fixture).open).toBe(true);
      expect(title(fixture)).toBe('Installare la mod?');
      expect(body(fixture)).toContain('Trattore finto');
      expect(body(fixture)).toContain('FS25_Finta7.zip');
      expect(body(fixture)).toContain('Mario · v2.1.0.0 · 16.07 MB');
      expect(body(fixture)).toContain('Nessun giocatore online: la partita è ferma.');
      expect(buttons(fixture)).toEqual(['Annulla', 'Installa']);
      expect(document.activeElement?.textContent?.trim()).toBe('Annulla');
    });

    it('«Richiede» avvisa che GIANTS non dice se scarica da solo le mod richieste', async () => {
      store.dialog.set(
        state({ entry: hubEntry('7', { deps: ['FS25_Base.zip', 'FS25_Altro.zip'] }) }),
      );
      const fixture = await render();

      const warning = root(fixture).querySelector('.warning');
      expect(warning?.textContent).toContain('Richiede: FS25_Base.zip, FS25_Altro.zip');
      expect(warning?.textContent).toContain('GIANTS non dice se le scarica da solo');
    });

    it('senza «Deps» non c’è l’avviso', async () => {
      store.dialog.set(state());
      const fixture = await render();

      expect(root(fixture).querySelector('.warning')).toBeNull();
    });

    it('se la partita non risulta più ferma lo dice, e «Installa» è spento', async () => {
      store.dialog.set(state());
      const fixture = await render(false);

      expect(body(fixture)).not.toContain('la partita è ferma');
      expect(body(fixture)).toContain(
        'La partita non risulta ferma: il sito rifiuterà l’installazione.',
      );
      expect(button(fixture, 'Installa').getAttribute('aria-disabled')).toBe('true');
    });

    it('«Installa», «Annulla» e Esc passano dallo store', async () => {
      store.dialog.set(state());
      const fixture = await render();

      button(fixture, 'Installa').click();
      expect(store.confirm).toHaveBeenCalledOnce();

      button(fixture, 'Annulla').click();
      expect(store.dismiss).toHaveBeenCalledOnce();

      const escape = new Event('cancel', { cancelable: true });
      dialog(fixture).dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(true);
      expect(store.dismiss).toHaveBeenCalledTimes(2);
    });
  });

  describe('da link o numero', () => {
    const link = (overrides: Partial<HubDialogState> = {}): HubDialogState =>
      state({ phase: 'link', entry: null, id: null, ...overrides });

    it('ha il campo, il titolo e il collegamento per cercare su ModHub in un’altra scheda', async () => {
      store.dialog.set(link());
      const fixture = await render();

      expect(title(fixture)).toBe('Da link o numero');
      expect(root(fixture).querySelector('input#mod-hub-link')).not.toBeNull();
      const anchor = root(fixture).querySelector<HTMLAnchorElement>('a[target="_blank"]');
      expect(anchor?.getAttribute('href')).toBe(MODHUB_SEARCH_URL);
      expect(anchor?.getAttribute('rel')).toContain('noopener');
      expect(document.activeElement?.id).toBe('mod-hub-link');
    });

    it('con il campo vuoto non dice nulla di sbagliato e «Installa» è spento', async () => {
      store.dialog.set(link());
      const fixture = await render();

      expect(root(fixture).querySelector('.link-help')?.textContent?.trim()).toBe('');
      expect(root(fixture).querySelector('input')?.getAttribute('aria-invalid')).toBeNull();
      expect(button(fixture, 'Installa').getAttribute('aria-disabled')).toBe('true');
    });

    it('un numero riconosciuto lo dice e accende «Installa»', async () => {
      store.dialog.set(link());
      store.linkInput.set({ ok: true, id: '313880' });
      const fixture = await render();

      expect(root(fixture).querySelector('.link-help')?.textContent).toContain(
        'Riconosciuta: mod n. 313880',
      );
      expect(button(fixture, 'Installa').getAttribute('aria-disabled')).toBeNull();
      button(fixture, 'Installa').click();
      expect(store.confirm).toHaveBeenCalledOnce();
    });

    it('un testo che non va dice il motivo e lascia «Installa» spento', async () => {
      store.dialog.set(link());
      store.linkInput.set({ ok: false, problem: 'OTHER_SITE' });
      const fixture = await render();

      expect(root(fixture).querySelector('.link-help')?.textContent).toContain(
        'Il link deve essere di farming-simulator.com',
      );
      expect(root(fixture).querySelector('input')?.getAttribute('aria-invalid')).toBe('true');
      button(fixture, 'Installa').click();
      expect(store.confirm).not.toHaveBeenCalled();
    });

    it('quello che si scrive passa dallo store', async () => {
      store.dialog.set(link());
      const fixture = await render();
      const field = root(fixture).querySelector('input') as HTMLInputElement;

      field.value = '313880';
      field.dispatchEvent(new Event('input'));

      expect(store.setLinkText).toHaveBeenCalledWith('313880');
    });
  });

  describe('invio, attesa, esito ed errore', () => {
    it('durante l’invio dice di non chiudere la pagina, mostra il tempo e non ha pulsanti', async () => {
      store.dialog.set(state({ phase: 'sending' }));
      store.elapsedSec.set(42);
      const fixture = await render();

      expect(title(fixture)).toBe('Installazione in corso');
      expect(body(fixture)).toContain('Invio la richiesta a GIANTS… 0:42');
      expect(body(fixture)).toContain('Non chiudere la pagina.');
      expect(buttons(fixture)).toEqual([]);
    });

    it('in attesa dice cosa si controlla e ogni quanto, e ha «Smetti di aspettare»', async () => {
      store.dialog.set(state({ phase: 'waiting' }));
      store.elapsedSec.set(75);
      const fixture = await render();

      expect(body(fixture)).toContain('Il server scarica Trattore finto da ModHub… 1:15');
      expect(body(fixture)).toContain('ogni 10 secondi, per al massimo 3 minuti');
      expect(buttons(fixture)).toEqual(['Smetti di aspettare']);
      expect(document.activeElement?.textContent?.trim()).toBe('Smetti di aspettare');
      button(fixture, 'Smetti di aspettare').click();
      expect(store.stopWaiting).toHaveBeenCalledOnce();
    });

    it('da numero o link l’attesa dice solo il numero della mod', async () => {
      store.dialog.set(state({ phase: 'waiting', entry: null, id: '313880' }));
      const fixture = await render();

      expect(body(fixture)).toContain('Il server scarica la mod n. 313880 da ModHub');
    });

    it('a fatto dice quale mod è arrivata e come attivarla', async () => {
      store.dialog.set(state({ phase: 'done', added: [NEW_MOD] }));
      const fixture = await render();

      expect(title(fixture)).toBe('Fatto');
      expect(body(fixture)).toContain(
        'Trattore finto (1.50 MB) è sul server, tra le mod non attive.',
      );
      expect(body(fixture)).toContain('Attivala da «Sul server»');
      expect(buttons(fixture)).toEqual(['Chiudi']);
      button(fixture, 'Chiudi').click();
      expect(store.dismiss).toHaveBeenCalledOnce();
    });

    it('«Non è ancora arrivata» non è un errore: spiega i motivi e offre «Aggiorna elenco»', async () => {
      store.dialog.set(state({ phase: 'waited' }));
      const fixture = await render();

      expect(title(fixture)).toBe('Non è ancora arrivata');
      expect(root(fixture).querySelector('.head')?.classList.contains('warn')).toBe(true);
      expect(body(fixture)).toContain('Dopo 3 minuti Trattore finto non è tra le mod del server.');
      expect(body(fixture)).toContain('il sito non può distinguerli');
      expect(body(fixture)).not.toContain('Le ultime letture');
      expect(buttons(fixture)).toEqual(['Chiudi', 'Aggiorna elenco']);

      button(fixture, 'Aggiorna elenco').click();
      expect(store.refreshList).toHaveBeenCalledOnce();
    });

    it('se le ultime letture sono fallite lo dice', async () => {
      store.dialog.set(state({ phase: 'waited', unchecked: true }));
      const fixture = await render();

      expect(body(fixture)).toContain('Non sono riuscito a rileggere l’elenco');
      expect(body(fixture)).toContain('Le ultime letture dell’elenco non sono riuscite.');
    });

    it('un errore mostra il messaggio e, se si sa, che nessuna richiesta è partita', async () => {
      store.dialog.set(
        state({ phase: 'failed', message: 'Le mod si cambiano a partita ferma.', notSent: true }),
      );
      const fixture = await render();

      expect(title(fixture)).toBe('Installazione non riuscita');
      expect(body(fixture)).toContain('Le mod si cambiano a partita ferma.');
      expect(body(fixture)).toContain('Nessuna richiesta è stata inviata.');
      expect(buttons(fixture)).toEqual(['Chiudi']);
    });

    it('un errore senza certezza non dice che nulla è partito', async () => {
      store.dialog.set(state({ phase: 'failed', message: 'GIANTS non ha risposto.' }));
      const fixture = await render();

      expect(body(fixture)).not.toContain('Nessuna richiesta è stata inviata.');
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
