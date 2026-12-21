import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InstalledMod } from '../../../shared/api-types';
import type { InstalledList } from '../core/mod-manage-store';
import {
  fakeModManageStore,
  installedMod,
  provideFakeModManageStore,
  type FakeModManageStore,
} from '../core/mod-manage-store.testing';
import { ModManage } from './mod-manage';
import type { ManageAvailability } from './mod-manage-view';

// Mod inventate, mai quelle del server vero (P-06)
const HOUSE = installedMod('FS25_House.zip', {
  title: 'Casa Rossa',
  author: 'Officina',
  size: '3 MB',
});
const WARRIOR = installedMod('FS25_Warrior.zip', { title: 'Guerriero', modHub: false, issues: 2 });
const SILVER = installedMod('FS25_Silver.zip', { title: 'Argento', active: false, issues: 1 });
const STATION = installedMod('FS25_Station.zip', {
  title: 'Stazione',
  neededBy: ['FS25_Silo.zip', 'FS25_Farm.zip'],
});
const MODS = [HOUSE, WARRIOR, SILVER, STATION];

const READY: ManageAvailability = { kind: 'ready' };

function list(
  mods: readonly InstalledMod[] = MODS,
  savegame: string[] | null = ['FS25_House'],
): InstalledList {
  return {
    mods,
    savegame: savegame === null ? null : new Set(savegame),
    checkedAt: new Date(2026, 11, 11, 17, 5).toISOString(),
  };
}

describe('ModManage', () => {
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

  async function render(
    availability: ManageAvailability = READY,
  ): Promise<ComponentFixture<ModManage>> {
    const fixture = TestBed.createComponent(ModManage);
    fixture.componentRef.setInput('availability', availability);
    await fixture.whenStable();
    return fixture;
  }

  const root = (fixture: ComponentFixture<ModManage>): HTMLElement =>
    fixture.nativeElement as HTMLElement;

  function text(element: Element | null | undefined): string {
    return element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  }

  // Le righe come le legge un utente: titolo, stato e nome tecnico
  const items = (fixture: ComponentFixture<ModManage>): HTMLElement[] =>
    Array.from(root(fixture).querySelectorAll<HTMLElement>('.item'));
  const titles = (fixture: ComponentFixture<ModManage>): string[] =>
    items(fixture).map((item) => text(item.querySelector('.title')));
  const summary = (fixture: ComponentFixture<ModManage>): string =>
    text(root(fixture).querySelector('[role="status"]'));
  const checkbox = (item: HTMLElement): HTMLInputElement =>
    item.querySelector('input[type="checkbox"]') as HTMLInputElement;
  const trash = (item: HTMLElement): HTMLButtonElement =>
    item.querySelector('.icon-button') as HTMLButtonElement;
  const isOff = (element: Element): boolean => element.getAttribute('aria-disabled') === 'true';

  function barButton(fixture: ComponentFixture<ModManage>, start: string): HTMLButtonElement {
    const found = Array.from(root(fixture).querySelectorAll<HTMLButtonElement>('.bar button')).find(
      (button) => text(button).startsWith(start),
    );
    if (found === undefined) throw new Error(`pulsante ${start} mancante`);
    return found;
  }

  const barButtons = (fixture: ComponentFixture<ModManage>): string[] =>
    Array.from(root(fixture).querySelectorAll('.bar button')).map((button) => text(button));

  async function chooseFilter(fixture: ComponentFixture<ModManage>, label: string): Promise<void> {
    const option = Array.from(root(fixture).querySelectorAll('.option')).find((o) =>
      text(o).startsWith(label),
    );
    option?.querySelector<HTMLInputElement>('input[type="radio"]')?.click();
    await fixture.whenStable();
  }

  async function search(fixture: ComponentFixture<ModManage>, value: string): Promise<void> {
    const input = root(fixture).querySelector<HTMLInputElement>('input[type="search"]');
    if (input === null) throw new Error('campo di ricerca mancante');
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
  }

  describe('elenco (2A)', () => {
    beforeEach(() => store.list.set(list()));

    it('mostra le mod di GIANTS con titolo, stato, nome tecnico, autore, versione e peso', async () => {
      const fixture = await render();

      expect(titles(fixture)).toEqual(['Casa Rossa', 'Guerriero', 'Argento', 'Stazione']);
      const first = items(fixture)[0];
      expect(text(first?.querySelector('.badge'))).toBe('Attiva');
      expect(text(first?.querySelector('.file'))).toBe('FS25_House.zip');
      expect(text(first?.querySelector('.sub'))).toBe('Officina · v1.0.0.0 · 3 MB');
      expect(text(items(fixture)[2]?.querySelector('.badge'))).toBe('Non attiva');
      expect(summary(fixture)).toBe('4 mod');
    });

    it('dice dove si legge: l’ora di GIANTS e «Aggiorna»', async () => {
      const fixture = await render();

      expect(text(root(fixture).querySelector('.read-at'))).toMatch(
        /^Da GIANTS alle \d\d:\d\d · Aggiorna$/,
      );
      Array.from(root(fixture).querySelectorAll<HTMLButtonElement>('.read-at button'))[0]?.click();
      expect(store.load).toHaveBeenCalledOnce();
    });

    it('evidenzia le mod del salvataggio, quelle non da ModHub e i problemi', async () => {
      const fixture = await render();
      const badges = (index: number): string[] =>
        Array.from(items(fixture)[index]?.querySelectorAll('.badge') ?? []).map((b) => text(b));

      expect(badges(0)).toEqual(['Attiva', 'Nel salvataggio']);
      expect(badges(1)).toEqual(['Attiva', 'Non da ModHub', '2 problemi']);
      expect(badges(2)).toEqual(['Non attiva', '1 problema']);
    });

    it('una mod richiesta da altre ha il lucchetto, dice a chi serve e non ha né casella né cestino', async () => {
      const fixture = await render();
      const station = items(fixture)[3] as HTMLElement;

      expect(text(station.querySelector('.needed'))).toBe('Serve a: FS25_Silo.zip, FS25_Farm.zip');
      expect(station.querySelector('.needed app-icon')?.getAttribute('name')).toBe('lock');
      expect(checkbox(station).disabled).toBe(true);
      expect(isOff(trash(station))).toBe(true);
      expect(trash(station).getAttribute('aria-label')).toContain('altre mod attive la richiedono');
      trash(station).click();
      expect(store.ask).not.toHaveBeenCalled();
    });

    it('i chip contano le mod per stato, anche durante una ricerca', async () => {
      const fixture = await render();
      const counts = (): string[] =>
        Array.from(root(fixture).querySelectorAll('.option')).map((o) => text(o));

      expect(counts()).toEqual(['Tutte 4', 'Attive 3', 'Non attive 1']);
      await search(fixture, 'casa');
      expect(counts()).toEqual(['Tutte 1', 'Attive 1', 'Non attive 0']);
      expect(summary(fixture)).toBe('1 di 4 mod');
    });

    it('il filtro per stato e la ricerca per titolo o per nome del file', async () => {
      const fixture = await render();

      await chooseFilter(fixture, 'Non attive');
      expect(titles(fixture)).toEqual(['Argento']);
      expect(summary(fixture)).toBe('1 di 4 mod');

      await chooseFilter(fixture, 'Tutte');
      await search(fixture, 'fs25_warrior');
      expect(titles(fixture)).toEqual(['Guerriero']);

      await search(fixture, 'nessuna');
      expect(items(fixture)).toHaveLength(0);
      expect(summary(fixture)).toBe('Nessuna mod trovata');
    });

    it('con il salvataggio non letto lo dice, senza «Nel salvataggio» sulle mod (P-09)', async () => {
      store.list.set(list(MODS, null));
      const fixture = await render();

      expect(text(root(fixture).querySelector('.note'))).toContain('Il salvataggio non si è letto');
      expect(root(fixture).querySelector('.badge.save')).toBeNull();
    });
  });

  describe('lettura e errori', () => {
    it('prima dell’elenco c’è solo l’attesa, senza ricerca né filtri', async () => {
      store.loading.set(true);
      const fixture = await render();

      expect(summary(fixture)).toContain('Leggo l’elenco da GIANTS');
      expect(root(fixture).querySelector('input[type="search"]')).toBeNull();
      expect(items(fixture)).toHaveLength(0);
    });

    it('un errore senza elenco mostra il messaggio e «Riprova»', async () => {
      store.error.set('GIANTS non risponde.');
      const fixture = await render();

      expect(text(root(fixture).querySelector('[role="alert"]'))).toBe('GIANTS non risponde.');
      const retry = Array.from(root(fixture).querySelectorAll('button')).find(
        (button) => text(button) === 'Riprova',
      );
      retry?.click();
      expect(store.load).toHaveBeenCalledOnce();
    });

    it('un errore con l’elenco già letto lo tiene in vista', async () => {
      store.list.set(list());
      store.error.set('GIANTS non risponde.');
      const fixture = await render();

      expect(items(fixture)).toHaveLength(4);
      expect(text(root(fixture).querySelector('[role="alert"]'))).toBe('GIANTS non risponde.');
    });

    it('«Fine» esce dalla gestione', async () => {
      store.list.set(list());
      const fixture = await render();
      const done = Array.from(root(fixture).querySelectorAll('button')).find(
        (button) => text(button) === 'Fine',
      );
      done?.click();

      expect(store.close).toHaveBeenCalledOnce();
    });
  });

  describe('scelte e barra delle azioni', () => {
    beforeEach(() => store.list.set(list()));

    it('senza scelte non c’è la barra', async () => {
      const fixture = await render();

      expect(root(fixture).querySelector('.bar')).toBeNull();
    });

    it('la casella passa dallo store; spuntata se la mod è tra le scelte', async () => {
      store.selected.set([SILVER.file]);
      const fixture = await render();

      expect(checkbox(items(fixture)[2] as HTMLElement).checked).toBe(true);
      expect(checkbox(items(fixture)[0] as HTMLElement).checked).toBe(false);
      checkbox(items(fixture)[0] as HTMLElement).click();
      expect(store.toggle).toHaveBeenCalledWith('FS25_House.zip');
    });

    it('con 5 scelte le altre caselle si spengono, quelle scelte no (D-109)', async () => {
      const many = ['A', 'B', 'C', 'D', 'E', 'F'].map((name) =>
        installedMod(`FS25_${name}.zip`, { active: false }),
      );
      store.list.set(list(many, []));
      store.selected.set(many.slice(0, 5).map((mod) => mod.file));
      const fixture = await render();

      expect(items(fixture).map((item) => checkbox(item).disabled)).toEqual([
        false,
        false,
        false,
        false,
        false,
        true,
      ]);
    });

    it('la barra dice quante sono e ha «Deseleziona»; una sola azione se tutte le scelte sono uguali', async () => {
      store.selected.set([SILVER.file]);
      store.toActivate.set([SILVER]);
      const fixture = await render();

      expect(text(root(fixture).querySelector('.bar-count'))).toBe('1 scelta (max 5)');
      expect(barButtons(fixture)).toEqual(['Deseleziona', 'Attiva (1)']);
      barButton(fixture, 'Deseleziona').click();
      expect(store.clearSelection).toHaveBeenCalledOnce();
    });

    it('con scelte miste ci sono Disattiva e Attiva, ognuno con le sue mod', async () => {
      store.selected.set([HOUSE.file, WARRIOR.file, SILVER.file]);
      store.toDeactivate.set([HOUSE, WARRIOR]);
      store.toActivate.set([SILVER]);
      const fixture = await render();

      expect(text(root(fixture).querySelector('.bar-count'))).toBe('3 scelte (max 5)');
      expect(barButtons(fixture)).toEqual(['Deseleziona', 'Disattiva (2)', 'Attiva (1)']);

      barButton(fixture, 'Disattiva').click();
      barButton(fixture, 'Attiva').click();
      expect(store.ask).toHaveBeenNthCalledWith(1, 'deactivate', undefined);
      expect(store.ask).toHaveBeenNthCalledWith(2, 'activate', undefined);
    });

    it('il cestino apre la conferma di Elimina su quella mod', async () => {
      const fixture = await render();
      trash(items(fixture)[2] as HTMLElement).click();

      expect(store.ask).toHaveBeenCalledWith('delete', 'FS25_Silver.zip');
    });
  });

  describe('quando non si può agire', () => {
    beforeEach(() => {
      store.list.set(list());
      store.selected.set([SILVER.file]);
      store.toActivate.set([SILVER]);
    });

    it('con la partita non ferma c’è il motivo e le azioni sono spente', async () => {
      const fixture = await render({
        kind: 'blocked',
        text: 'Le mod si cambiano a partita ferma: ferma prima la partita.',
      });

      expect(text(root(fixture).querySelector('.note'))).toBe(
        'Le mod si cambiano a partita ferma: ferma prima la partita.',
      );
      expect(isOff(barButton(fixture, 'Attiva'))).toBe(true);
      expect(isOff(trash(items(fixture)[2] as HTMLElement))).toBe(true);
      barButton(fixture, 'Attiva').click();
      trash(items(fixture)[2] as HTMLElement).click();
      expect(store.ask).not.toHaveBeenCalled();
    });

    it('durante l’attesa di 60 s i pulsanti mostrano i secondi e non fanno nulla', async () => {
      store.cooldownSec.set(41);
      const fixture = await render();

      expect(barButtons(fixture)).toEqual(['Deseleziona', 'Attiva (1) · 41 s']);
      expect(text(root(fixture).querySelector('.note'))).toContain('tra 41 s');
      expect(isOff(barButton(fixture, 'Attiva'))).toBe(true);
      expect(isOff(trash(items(fixture)[2] as HTMLElement))).toBe(true);
      barButton(fixture, 'Attiva').click();
      expect(store.ask).not.toHaveBeenCalled();
    });

    it('mentre l’elenco si rilegge le azioni restano spente', async () => {
      store.loading.set(true);
      const fixture = await render();

      expect(isOff(barButton(fixture, 'Attiva'))).toBe(true);
      barButton(fixture, 'Attiva').click();
      expect(store.ask).not.toHaveBeenCalled();
    });

    it('quando si può, i pulsanti sono accesi e non c’è nessuna nota', async () => {
      const fixture = await render();

      expect(isOff(barButton(fixture, 'Attiva'))).toBe(false);
      expect(isOff(trash(items(fixture)[2] as HTMLElement))).toBe(false);
      expect(root(fixture).querySelector('.note')).toBeNull();
    });
  });

  describe('Carica zip (D-129)', () => {
    beforeEach(() => store.list.set(list()));

    const upload = (fixture: ComponentFixture<ModManage>): HTMLButtonElement => {
      const found = Array.from(
        root(fixture).querySelectorAll<HTMLButtonElement>('.head-actions button'),
      ).find((button) => text(button).startsWith('Carica zip'));
      if (found === undefined) throw new Error('pulsante «Carica zip» mancante');
      return found;
    };
    const fileInput = (fixture: ComponentFixture<ModManage>): HTMLInputElement =>
      root(fixture).querySelector('input[type="file"]') as HTMLInputElement;

    // Il selettore del browser non si apre in jsdom: si guarda solo se il pulsante lo chiede
    function spyOnPicker(fixture: ComponentFixture<ModManage>): ReturnType<typeof vi.spyOn> {
      return vi.spyOn(fileInput(fixture), 'click').mockImplementation(() => undefined);
    }

    function choose(fixture: ComponentFixture<ModManage>, files: File[]): void {
      const input = fileInput(fixture);
      Object.defineProperty(input, 'files', {
        configurable: true,
        value: { length: files.length, item: (index: number) => files[index] ?? null },
      });
      input.dispatchEvent(new Event('change'));
    }

    it('sta nell’intestazione accanto a «Fine», con l’icona, ed è acceso quando si può', async () => {
      const fixture = await render();

      const labels = Array.from(root(fixture).querySelectorAll('.head-actions button')).map(text);
      expect(labels).toEqual(['Carica zip', 'Fine']);
      expect(upload(fixture).querySelector('svg')?.getAttribute('data-icon')).toBe('upload');
      expect(isOff(upload(fixture))).toBe(false);
    });

    it('il selettore prende un solo zip: niente «multiple» e solo .zip', async () => {
      const fixture = await render();

      const input = fileInput(fixture);
      expect(input.multiple).toBe(false);
      expect(input.accept).toBe('.zip,application/zip');
    });

    it('il clic apre il selettore dei file', async () => {
      const fixture = await render();
      const picker = spyOnPicker(fixture);
      upload(fixture).click();

      expect(picker).toHaveBeenCalledOnce();
    });

    it('con la partita non ferma è spento e non apre il selettore', async () => {
      const fixture = await render({
        kind: 'blocked',
        text: 'Le mod si cambiano a partita ferma: ferma prima la partita.',
      });
      const picker = spyOnPicker(fixture);

      expect(isOff(upload(fixture))).toBe(true);
      upload(fixture).click();
      expect(picker).not.toHaveBeenCalled();
    });

    it('durante l’attesa di 60 s mostra i secondi e non apre il selettore', async () => {
      store.cooldownSec.set(41);
      const fixture = await render();
      const picker = spyOnPicker(fixture);

      expect(text(upload(fixture))).toBe('Carica zip · 41 s');
      expect(isOff(upload(fixture))).toBe(true);
      upload(fixture).click();
      expect(picker).not.toHaveBeenCalled();
    });

    it('mentre l’elenco si rilegge è spento', async () => {
      store.loading.set(true);
      const fixture = await render();
      const picker = spyOnPicker(fixture);

      expect(isOff(upload(fixture))).toBe(true);
      upload(fixture).click();
      expect(picker).not.toHaveBeenCalled();
    });

    it('il file scelto passa allo store, e il selettore si azzera per poterlo riscegliere', async () => {
      const fixture = await render();
      const file = new File(['PK'], 'FS25_New.zip', { type: 'application/zip' });
      choose(fixture, [file]);

      expect(store.pickUpload).toHaveBeenCalledOnce();
      expect(store.pickUpload).toHaveBeenCalledWith(file);
      expect(fileInput(fixture).value).toBe('');
    });

    it('un selettore chiuso senza scegliere non fa nulla', async () => {
      const fixture = await render();
      choose(fixture, []);

      expect(store.pickUpload).not.toHaveBeenCalled();
    });

    it('contiene il dialogo del caricamento, che sa se la partita è ferma', async () => {
      const fixture = await render();

      expect(root(fixture).querySelector('app-mod-upload-dialog')).not.toBeNull();
    });
  });

  it('contiene il dialogo di conferma, che sa se la partita è ferma', async () => {
    store.list.set(list());
    const fixture = await render();

    expect(root(fixture).querySelector('app-mod-manage-dialog')).not.toBeNull();
  });
});
