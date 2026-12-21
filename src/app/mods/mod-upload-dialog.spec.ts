import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { UploadDialogState } from '../core/mod-manage-store';
import {
  fakeModManageStore,
  provideFakeModManageStore,
  type FakeModManageStore,
} from '../core/mod-manage-store.testing';
import { ModUploadDialog, uploadView } from './mod-upload-dialog';

const SIZE = 84 * 1024 * 1024;

function state(overrides: Partial<UploadDialogState> = {}): UploadDialogState {
  return {
    phase: 'confirm',
    fileName: 'FS25_New.zip',
    size: SIZE,
    nameProblem: null,
    sizeProblem: null,
    percent: 0,
    uploadedSec: null,
    sendingSince: null,
    message: null,
    notSent: false,
    ...overrides,
  };
}

describe('uploadView', () => {
  it('ogni schermata ha il suo titolo e la sua icona', () => {
    expect(uploadView('confirm', 'FS25_New.zip')).toMatchObject({
      title: 'Carica uno zip sul server',
      icon: 'upload',
      tone: 'ok',
    });
    expect(uploadView('uploading', 'FS25_New.zip').title).toBe('Carico FS25_New.zip');
    expect(uploadView('sending', 'FS25_New.zip').title).toBe('Carico FS25_New.zip');
    expect(uploadView('done', 'FS25_New.zip')).toMatchObject({ title: 'Fatto', icon: 'check' });
    expect(uploadView('failed', 'FS25_New.zip')).toMatchObject({
      title: 'Caricamento non riuscito',
      icon: 'alert',
      tone: 'danger',
    });
  });
});

describe('ModUploadDialog', () => {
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

  async function render(stopped = true): Promise<ComponentFixture<ModUploadDialog>> {
    const fixture = TestBed.createComponent(ModUploadDialog);
    fixture.componentRef.setInput('stopped', stopped);
    await fixture.whenStable();
    return fixture;
  }

  const root = (fixture: ComponentFixture<ModUploadDialog>): HTMLElement =>
    fixture.nativeElement as HTMLElement;
  const dialog = (fixture: ComponentFixture<ModUploadDialog>): HTMLDialogElement =>
    root(fixture).querySelector('dialog') as HTMLDialogElement;
  const body = (fixture: ComponentFixture<ModUploadDialog>): string =>
    root(fixture).querySelector('.body')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const buttons = (fixture: ComponentFixture<ModUploadDialog>): string[] =>
    Array.from(root(fixture).querySelectorAll('.actions button')).map(
      (button) => button.textContent?.trim() ?? '',
    );
  const button = (fixture: ComponentFixture<ModUploadDialog>, label: string): HTMLButtonElement => {
    const found = Array.from(root(fixture).querySelectorAll<HTMLButtonElement>('button')).find(
      (candidate) => candidate.textContent?.trim() === label,
    );
    if (found === undefined) throw new Error(`pulsante ${label} mancante`);
    return found;
  };
  const title = (fixture: ComponentFixture<ModUploadDialog>): string =>
    root(fixture).querySelector('h2')?.textContent?.trim() ?? '';
  // Per ogni passo: il nome e il valore a destra, come li legge chi guarda la finestra
  const steps = (fixture: ComponentFixture<ModUploadDialog>): string[][] =>
    Array.from(root(fixture).querySelectorAll('.step')).map((step) => [
      step.querySelector('.step-name')?.textContent?.trim() ?? '',
      step.querySelector('.step-value')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    ]);
  const checks = (fixture: ComponentFixture<ModUploadDialog>): HTMLElement[] =>
    Array.from(root(fixture).querySelectorAll<HTMLElement>('.check'));

  it('senza stato il dialogo è chiuso e vuoto', async () => {
    const fixture = await render();

    expect(dialog(fixture).open).toBe(false);
    expect(root(fixture).querySelector('h2')).toBeNull();
  });

  describe('conferma', () => {
    it('si apre con nome, peso e tre controlli superati; il focus va ad «Annulla»', async () => {
      store.upload.set(state());
      const fixture = await render();

      expect(dialog(fixture).open).toBe(true);
      expect(title(fixture)).toBe('Carica uno zip sul server');
      expect(root(fixture).querySelector('.file-name')?.textContent).toBe('FS25_New.zip');
      expect(root(fixture).querySelector('.file-meta')?.textContent).toBe(
        '84 MB · scelto dal tuo computer',
      );
      expect(checks(fixture).map((check) => check.textContent?.trim())).toEqual([
        'Nome ammesso e libero',
        'Peso sotto il limite di 1 GB',
        'Partita ferma: nessun giocatore online',
      ]);
      expect(checks(fixture).some((check) => check.classList.contains('bad'))).toBe(false);
      expect(body(fixture)).toContain(
        'La mod resta non attiva finché non la attivi da Gestisci. Un file per volta.',
      );
      expect(buttons(fixture)).toEqual(['Annulla', 'Carica']);
      expect(document.activeElement?.textContent?.trim()).toBe('Annulla');
    });

    it('«Carica» è attivo quando tutti i controlli passano e manda il caricamento allo store', async () => {
      store.upload.set(state());
      const fixture = await render();

      const upload = button(fixture, 'Carica');
      expect(upload.getAttribute('aria-disabled')).toBeNull();
      upload.click();
      expect(store.confirmUpload).toHaveBeenCalledOnce();
    });

    it('un nome non ammesso o già presente è segnato con icona e testo, e «Carica» è spento', async () => {
      store.upload.set(state({ nameProblem: 'taken' }));
      const fixture = await render();

      const [name] = checks(fixture);
      expect(name?.classList.contains('bad')).toBe(true);
      expect(name?.textContent).toContain('Sul server c’è già una mod con questo nome');
      expect(name?.querySelector('svg')?.getAttribute('data-icon')).toBe('alert');
      expect(checks(fixture)[1]?.querySelector('svg')?.getAttribute('data-icon')).toBe('check');
      const upload = button(fixture, 'Carica');
      expect(upload.getAttribute('aria-disabled')).toBe('true');
      upload.click();
      expect(store.confirmUpload).not.toHaveBeenCalled();
    });

    it('un nome con caratteri non ammessi dice cosa si può usare', async () => {
      store.upload.set(state({ nameProblem: 'invalid' }));
      const fixture = await render();

      expect(checks(fixture)[0]?.textContent).toContain(
        'Il nome può avere solo lettere, cifre, _ - . e finire con .zip.',
      );
    });

    it('un file oltre il limite manda a GIANTS; un file vuoto lo dice', async () => {
      store.upload.set(state({ sizeProblem: 'too-big' }));
      const fixture = await render();
      expect(checks(fixture)[1]?.textContent).toContain(
        'Il file supera 1 GB: caricalo dal pannello di GIANTS.',
      );
      expect(button(fixture, 'Carica').getAttribute('aria-disabled')).toBe('true');

      store.upload.set(state({ sizeProblem: 'empty' }));
      await fixture.whenStable();
      expect(checks(fixture)[1]?.textContent).toContain('Il file è vuoto.');
    });

    it('se la partita non risulta ferma lo dice e «Carica» è spento', async () => {
      store.upload.set(state());
      const fixture = await render(false);

      const last = checks(fixture)[2];
      expect(last?.classList.contains('bad')).toBe(true);
      expect(last?.textContent).toContain(
        'La partita non risulta ferma: il sito rifiuterà il caricamento.',
      );
      expect(button(fixture, 'Carica').getAttribute('aria-disabled')).toBe('true');
    });

    it('«Annulla» e Esc passano dallo store', async () => {
      store.upload.set(state());
      const fixture = await render();

      button(fixture, 'Annulla').click();
      expect(store.dismissUpload).toHaveBeenCalledOnce();

      const escape = new Event('cancel', { cancelable: true });
      dialog(fixture).dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(true);
      expect(store.dismissUpload).toHaveBeenCalledTimes(2);
    });
  });

  describe('fase 1: caricato sul sito', () => {
    it('mostra la percentuale vera, il passo 2 in attesa, e non ha pulsanti', async () => {
      store.upload.set(state({ phase: 'uploading', percent: 37 }));
      const fixture = await render();

      expect(title(fixture)).toBe('Carico FS25_New.zip');
      expect(steps(fixture)).toEqual([
        ['1 · Caricato sul sito', '37%'],
        ['2 · Invio a GIANTS', 'In attesa'],
      ]);
      expect(body(fixture)).toContain('Tieni aperta la pagina fino alla fine.');
      const meter = root(fixture).querySelector<HTMLProgressElement>('progress');
      expect(meter?.value).toBe(37);
      expect(meter?.max).toBe(100);
      expect(buttons(fixture)).toEqual([]);
    });

    it('la percentuale si aggiorna mentre il file sale', async () => {
      store.upload.set(state({ phase: 'uploading', percent: 10 }));
      const fixture = await render();
      store.upload.set(state({ phase: 'uploading', percent: 64 }));
      await fixture.whenStable();

      expect(steps(fixture)[0]).toEqual(['1 · Caricato sul sito', '64%']);
      expect(root(fixture).querySelector<HTMLProgressElement>('progress')?.value).toBe(64);
    });
  });

  describe('fase 2: invio a GIANTS', () => {
    it('dice peso e secondi della fase 1 e conta i secondi dell’invio su 260', async () => {
      store.sendingSec.set(42);
      store.upload.set(
        state({ phase: 'sending', percent: 100, uploadedSec: 9, sendingSince: Date.now() }),
      );
      const fixture = await render();

      expect(steps(fixture)).toEqual([
        ['1 · Caricato sul sito', '84 MB in 9 s'],
        ['2 · Invio a GIANTS', '42 s su 260 s al massimo'],
      ]);
      expect(body(fixture)).toContain('Sto inviando lo zip a GIANTS…');
      expect(body(fixture)).toContain(
        'Tieni aperta la pagina. Se si interrompe, aggiorna l’elenco: potrebbe essere arrivato.',
      );
      expect(root(fixture).querySelector('progress')).toBeNull();
      expect(root(fixture).querySelector('[role="progressbar"]')).not.toBeNull();
      expect(buttons(fixture)).toEqual([]);
    });

    it('i secondi crescono con l’orologio dello store', async () => {
      store.upload.set(state({ phase: 'sending', uploadedSec: 3, sendingSince: 1 }));
      const fixture = await render();
      store.sendingSec.set(7);
      await fixture.whenStable();

      expect(steps(fixture)[1]).toEqual(['2 · Invio a GIANTS', '7 s su 260 s al massimo']);
    });
  });

  describe('esito', () => {
    it('a fatto dice che il file è sul server, non attiva, e si chiude con «Chiudi»', async () => {
      store.upload.set(state({ phase: 'done' }));
      const fixture = await render();

      expect(title(fixture)).toBe('Fatto');
      expect(body(fixture)).toContain('FS25_New.zip è sul server e non è attiva.');
      expect(body(fixture)).toContain('L’elenco è stato riletto da GIANTS: attivala da Gestisci');
      expect(buttons(fixture)).toEqual(['Chiudi']);
      expect(document.activeElement?.textContent?.trim()).toBe('Chiudi');
      button(fixture, 'Chiudi').click();
      expect(store.dismissUpload).toHaveBeenCalledOnce();
    });

    it('un errore mostra il messaggio e, se si sa, che nessun file è arrivato a GIANTS', async () => {
      store.upload.set(
        state({
          phase: 'failed',
          message: 'Le mod si cambiano a partita ferma.',
          notSent: true,
        }),
      );
      const fixture = await render();

      expect(title(fixture)).toBe('Caricamento non riuscito');
      expect(body(fixture)).toContain('Le mod si cambiano a partita ferma.');
      expect(body(fixture)).toContain('Nessun file è arrivato a GIANTS.');
      expect(body(fixture)).not.toContain('eliminalo da Gestisci');
    });

    it('un errore senza certezza non dice che nulla è arrivato: manda a guardare l’elenco', async () => {
      store.cooldownSec.set(42);
      store.upload.set(
        state({ phase: 'failed', message: 'GIANTS non ha risposto.', notSent: false }),
      );
      const fixture = await render();

      expect(body(fixture)).not.toContain('Nessun file è arrivato a GIANTS.');
      expect(body(fixture)).toContain(
        'Guarda l’elenco: se il file c’è ed è incompleto, eliminalo da Gestisci prima di riprovare.',
      );
      expect(body(fixture)).toContain('Non riprovo da solo: potrai riprovare tra 42 secondi.');
    });

    it('senza attesa in corso non parla di secondi', async () => {
      store.upload.set(state({ phase: 'failed', message: 'Errore.', notSent: true }));
      const fixture = await render();

      expect(body(fixture)).not.toContain('Non riprovo da solo');
    });

    it('quando lo stato sparisce il dialogo si chiude', async () => {
      store.upload.set(state());
      const fixture = await render();
      expect(dialog(fixture).open).toBe(true);

      store.upload.set(null);
      await fixture.whenStable();

      expect(dialog(fixture).open).toBe(false);
    });
  });
});
