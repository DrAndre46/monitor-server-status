import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  fakeModManageStore,
  provideFakeModManageStore,
  type FakeModManageStore,
} from '../core/mod-manage-store.testing';
import {
  fakeModHubStore,
  hubCatalog,
  hubEntry,
  provideFakeModHubStore,
  type FakeModHubStore,
} from '../core/modhub-store.testing';
import type { ManageAvailability } from './mod-manage-view';
import { ModHub } from './modhub';

// Mod inventate, mai quelle del catalogo vero
const CASA = hubEntry('1', { title: 'Casa Rossa', author: 'Officina', file: 'FS25_Casa.zip' });
const SILO = hubEntry('2', { title: 'Silo Grande', deps: ['FS25_Base.zip'] });
const FIENO = hubEntry('3', { title: 'Fieno', author: 'Società Àgricola' });

const READY: ManageAvailability = { kind: 'ready' };

describe('ModHub', () => {
  let hub: FakeModHubStore;
  let manage: FakeModManageStore;

  beforeEach(() => {
    hub = fakeModHubStore();
    manage = fakeModManageStore();
    TestBed.configureTestingModule({
      providers: [provideFakeModHubStore(hub), provideFakeModManageStore(manage)],
    });
    // jsdom non implementa showModal() e close() di <dialog>: li si imita come fa il browser
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false;
    };
  });

  async function render(
    availability: ManageAvailability = READY,
  ): Promise<ComponentFixture<ModHub>> {
    const fixture = TestBed.createComponent(ModHub);
    fixture.componentRef.setInput('availability', availability);
    await fixture.whenStable();
    return fixture;
  }

  const root = (fixture: ComponentFixture<ModHub>): HTMLElement =>
    fixture.nativeElement as HTMLElement;

  function text(element: Element | null | undefined): string {
    return element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  }

  const entries = (fixture: ComponentFixture<ModHub>): HTMLElement[] =>
    Array.from(root(fixture).querySelectorAll<HTMLElement>('.entry'));
  const titles = (fixture: ComponentFixture<ModHub>): string[] =>
    entries(fixture).map((item) => text(item.querySelector('.title')));
  const install = (item: HTMLElement): HTMLButtonElement | null =>
    item.querySelector<HTMLButtonElement>('.install');
  const isOff = (element: Element): boolean => element.getAttribute('aria-disabled') === 'true';
  const pageButton = (fixture: ComponentFixture<ModHub>, name: string): HTMLButtonElement =>
    root(fixture).querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement;
  const linkButton = (fixture: ComponentFixture<ModHub>): HTMLButtonElement => {
    const found = Array.from(
      root(fixture).querySelectorAll<HTMLButtonElement>('.hub-toolbar button'),
    ).find((button) => text(button) === 'Da link');
    if (found === undefined) throw new Error('«Da link» mancante');
    return found;
  };

  async function search(fixture: ComponentFixture<ModHub>, value: string): Promise<void> {
    const input = root(fixture).querySelector<HTMLInputElement>('input[type="search"]');
    if (input === null) throw new Error('campo di ricerca mancante');
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  }

  function withCatalog(overrides = {}): void {
    hub.catalog.set(
      hubCatalog([CASA, SILO, FIENO], { from: 1, to: 250, total: 5058, ...overrides }),
    );
  }

  it('entrando nella vista apre il catalogo', async () => {
    await render();

    expect(hub.openCatalog).toHaveBeenCalledOnce();
  });

  describe('lettura ed errori', () => {
    it('durante la prima lettura dice che può richiedere qualche secondo', async () => {
      hub.loading.set(true);
      const fixture = await render();

      expect(text(root(fixture))).toContain('Leggo il catalogo da GIANTS');
      expect(entries(fixture)).toEqual([]);
    });

    it('un errore ha il messaggio e «Riprova»', async () => {
      hub.error.set('Non sono riuscito a leggere il catalogo ModHub dal server.');
      const fixture = await render();

      expect(text(root(fixture).querySelector('[role="alert"]'))).toContain(
        'Non sono riuscito a leggere il catalogo ModHub',
      );
      const retry = Array.from(
        root(fixture).querySelectorAll<HTMLButtonElement>('.error button'),
      ).find((button) => text(button) === 'Riprova');
      retry?.click();
      expect(hub.reloadCatalog).toHaveBeenCalledOnce();
    });

    it('con la lettura in corso il pulsante dice «Nuovo tentativo…» ed è spento', async () => {
      hub.error.set('Errore.');
      hub.loading.set(true);
      const fixture = await render();

      const retry = root(fixture).querySelector<HTMLButtonElement>('.error button');
      expect(text(retry)).toBe('Nuovo tentativo…');
      expect(retry?.disabled).toBe(true);
    });
  });

  describe('catalogo', () => {
    it('mostra le righe con titolo, autore, versione, peso e file', async () => {
      withCatalog();
      const fixture = await render();

      expect(titles(fixture)).toEqual(['Casa Rossa', 'Silo Grande', 'Fieno']);
      const [first] = entries(fixture);
      expect(text(first?.querySelector('.sub'))).toBe('Officina · v1.0.0.0 · 16.07 MB');
      expect(text(first?.querySelector('.file'))).toBe('FS25_Casa.zip');
    });

    it('«Richiede» compare solo per le mod con «Deps»', async () => {
      withCatalog();
      const fixture = await render();

      const [casa, silo] = entries(fixture);
      expect(casa?.querySelector('.requires')).toBeNull();
      expect(text(silo?.querySelector('.requires'))).toBe('Richiede: FS25_Base.zip');
    });

    it('le mod già sul server non hanno «Installa»', async () => {
      withCatalog();
      hub.installedFiles.set(new Set(['FS25_Casa.zip']));
      const fixture = await render();

      const [casa, silo] = entries(fixture);
      expect(text(casa?.querySelector('.badge'))).toBe('Già sul server');
      expect(casa === undefined ? null : install(casa)).toBeNull();
      expect(silo === undefined ? null : install(silo)).not.toBeNull();
    });

    it('«1–250 di 5058» dice quale pagina è', async () => {
      withCatalog();
      const fixture = await render();

      expect(text(root(fixture).querySelector('.hub-range'))).toBe('1–250 di 5058');
    });

    it('durante una nuova lettura il catalogo vecchio resta e il conteggio dice che si legge', async () => {
      withCatalog();
      hub.loading.set(true);
      const fixture = await render();

      expect(text(root(fixture).querySelector('.hub-range'))).toBe('Leggo il catalogo…');
      expect(titles(fixture)).toHaveLength(3);
      expect(root(fixture).querySelector('ul')?.getAttribute('aria-busy')).toBe('true');
    });

    it('una categoria vuota lo dice', async () => {
      hub.catalog.set(hubCatalog([], { from: 0, to: 0, total: 0 }));
      const fixture = await render();

      expect(text(root(fixture))).toContain('Questa categoria non ha mod');
    });
  });

  describe('filtro della pagina', () => {
    it('cerca per titolo, file e autore e dice quante mod restano', async () => {
      withCatalog();
      const fixture = await render();
      expect(text(root(fixture))).toContain('3 mod in questa pagina');

      await search(fixture, 'agricola');
      expect(titles(fixture)).toEqual(['Fieno']);
      expect(text(root(fixture))).toContain('1 di 3 mod in questa pagina');

      await search(fixture, 'fs25_casa');
      expect(titles(fixture)).toEqual(['Casa Rossa']);
    });

    it('dice che il catalogo non ha una ricerca: il filtro vale solo per la pagina', async () => {
      withCatalog();
      const fixture = await render();

      expect(text(root(fixture))).toContain(
        'Il catalogo non ha una ricerca: il filtro vale solo per questa pagina.',
      );
    });

    it('senza risultati lo dice', async () => {
      withCatalog();
      const fixture = await render();

      await search(fixture, 'xyz');

      expect(titles(fixture)).toEqual([]);
      expect(text(root(fixture))).toContain('Nessuna mod trovata in questa pagina');
    });
  });

  describe('categoria e pagine', () => {
    it('il menu ha le categorie in italiano e mostra quella scelta', async () => {
      withCatalog();
      hub.category.set(10);
      const fixture = await render();

      const select = root(fixture).querySelector('select') as HTMLSelectElement;
      expect(Array.from(select.options).map((option) => option.textContent?.trim())).toEqual([
        'Tutte',
        'Ultime arrivate',
        'Mappe (Europa)',
      ]);
      expect(select.value).toBe('10');
    });

    it('scegliere una categoria passa dallo store e il menu non cambia da solo', async () => {
      withCatalog();
      const fixture = await render();
      const select = root(fixture).querySelector('select') as HTMLSelectElement;

      select.value = '5';
      select.dispatchEvent(new Event('change'));

      expect(hub.chooseCategory).toHaveBeenCalledWith(5);
      // Finché il negozio non cambia la categoria, il menu resta su quella che si vede
      expect(select.value).toBe('1');
    });

    it('il menu è spento durante la lettura', async () => {
      withCatalog();
      hub.loading.set(true);
      const fixture = await render();

      expect((root(fixture).querySelector('select') as HTMLSelectElement).disabled).toBe(true);
    });

    it('le frecce sono spente alla prima e all’ultima pagina', async () => {
      withCatalog();
      const fixture = await render();
      expect(pageButton(fixture, 'Pagina precedente').disabled).toBe(true);
      expect(pageButton(fixture, 'Pagina successiva').disabled).toBe(true);

      hub.hasNext.set(true);
      await fixture.whenStable();
      expect(pageButton(fixture, 'Pagina successiva').disabled).toBe(false);

      hub.hasPrevious.set(true);
      await fixture.whenStable();
      expect(pageButton(fixture, 'Pagina precedente').disabled).toBe(false);
    });

    it('le frecce passano dallo store', async () => {
      withCatalog();
      hub.hasNext.set(true);
      hub.hasPrevious.set(true);
      const fixture = await render();

      pageButton(fixture, 'Pagina successiva').click();
      pageButton(fixture, 'Pagina precedente').click();

      expect(hub.nextPage).toHaveBeenCalledOnce();
      expect(hub.previousPage).toHaveBeenCalledOnce();
    });

    it('con la lettura in corso le frecce sono spente', async () => {
      withCatalog();
      hub.hasNext.set(true);
      hub.hasPrevious.set(true);
      hub.loading.set(true);
      const fixture = await render();

      expect(pageButton(fixture, 'Pagina successiva').disabled).toBe(true);
      expect(pageButton(fixture, 'Pagina precedente').disabled).toBe(true);
    });
  });

  describe('installare', () => {
    it('«Installa» di una riga apre la conferma per quella mod', async () => {
      withCatalog();
      const fixture = await render();
      const [, silo] = entries(fixture);

      const button = silo === undefined ? null : install(silo);
      expect(button?.getAttribute('aria-label')).toBe('Installa Silo Grande');
      button?.click();

      expect(hub.askEntry).toHaveBeenCalledWith(SILO);
    });

    it('«Da link» apre il dialogo del campo', async () => {
      withCatalog();
      const fixture = await render();

      linkButton(fixture).click();

      expect(hub.askLink).toHaveBeenCalledOnce();
    });

    it('con la partita non ferma i pulsanti sono spenti e c’è il motivo', async () => {
      withCatalog();
      const fixture = await render({
        kind: 'blocked',
        text: 'Le mod si cambiano a partita ferma: ferma prima la partita.',
      });

      expect(text(root(fixture).querySelector('.note'))).toBe(
        'Le mod si cambiano a partita ferma: ferma prima la partita.',
      );
      const [casa] = entries(fixture);
      const button = casa === undefined ? null : install(casa);
      expect(button === null ? false : isOff(button)).toBe(true);
      button?.click();
      linkButton(fixture).click();

      expect(isOff(linkButton(fixture))).toBe(true);
      expect(hub.askEntry).not.toHaveBeenCalled();
      expect(hub.askLink).not.toHaveBeenCalled();
    });

    it('nell’attesa di 60 s i pulsanti sono spenti e c’è il conto alla rovescia', async () => {
      withCatalog();
      manage.cooldownSec.set(37);
      const fixture = await render();

      expect(text(root(fixture).querySelector('.note'))).toContain('tra 37 s');
      const [casa] = entries(fixture);
      const button = casa === undefined ? null : install(casa);
      button?.click();

      expect(button === null ? false : isOff(button)).toBe(true);
      expect(hub.askEntry).not.toHaveBeenCalled();
    });
  });
});
