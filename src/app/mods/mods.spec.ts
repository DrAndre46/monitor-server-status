import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  LogAnalysis,
  ModsResponse,
  ServerState,
  StatusResponse,
} from '../../../shared/api-types';
import { AnalysisStore } from '../core/analysis-store';
import { conflict, report, sampleAnalysis } from '../core/analysis.testing';
import {
  fakeModManageStore,
  provideFakeModManageStore,
  type FakeModManageStore,
} from '../core/mod-manage-store.testing';
import { StatusStore } from '../core/status-store';
import { Mods, MODS_TIMEOUT_MS } from './mods';

const MODS_URL = '/api/mods';

// Risposta finta di /api/mods: nessun dato vero del server
const MODS: ModsResponse = {
  checkedAt: new Date(2026, 10, 11, 21, 7).toISOString(),
  active: [
    {
      name: 'FS25_Prova',
      title: 'Mod di prova',
      author: 'Autore finto',
      version: '1.0.0.0',
      hash: '0123456789abcdef',
      isDlc: false,
    },
  ],
};

// AnalysisStore finto: la pagina legge solo `analysis`, che in produzione viene dalla Home (T-23)
const analysis = signal<LogAnalysis | null>(null);

// Stato del server finto: la pagina legge solo `status` e `isStale` per decidere se offrire «Gestisci» (T-51)
const status = signal<StatusResponse | null>(null);
const stale = signal(false);

function serverStatus(state: ServerState, commandsEnabled = true): StatusResponse {
  return {
    state,
    checkedAt: new Date(2026, 11, 11, 17, 0).toISOString(),
    server: null,
    players: [],
    activeModCount: 1,
    ping: null,
    startup: null,
    runningSince: null,
    notes: [],
    commandsEnabled,
  };
}

// jsdom non cambia mai la visibilità della scheda: la si imposta a mano e si avvisa come il browser
let visibility: DocumentVisibilityState = 'visible';

function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('Mods', () => {
  let http: HttpTestingController;
  let manage: FakeModManageStore;

  beforeEach(() => {
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    analysis.set(null);
    status.set(null);
    stale.set(false);
    manage = fakeModManageStore();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        // I link al Log e alla Home (RouterLink) hanno bisogno del router
        provideRouter([]),
        { provide: AnalysisStore, useValue: { analysis } },
        { provide: StatusStore, useValue: { status, isStale: stale } },
        provideFakeModManageStore(manage),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    // Torna il getter di jsdom, definito sul prototipo di Document
    Reflect.deleteProperty(document, 'visibilityState');
    vi.useRealTimers();
  });

  const root = (fixture: ComponentFixture<Mods>): HTMLElement =>
    fixture.nativeElement as HTMLElement;

  const alertText = (fixture: ComponentFixture<Mods>): string =>
    root(fixture).querySelector('[role="alert"]')?.textContent?.trim() ?? '';

  it('chiede le mod una volta all’apertura e le passa alla tabella (D-77)', async () => {
    const fixture = TestBed.createComponent(Mods);
    http.expectOne(MODS_URL).flush(MODS);
    await fixture.whenStable();

    expect(root(fixture).querySelector('tbody .name')?.textContent).toContain('FS25_Prova');
    // Nessun polling: dopo la prima risposta non parte nessun'altra richiesta
    http.expectNone(MODS_URL);
  });

  it('senza analisi i filtri non caricate e scartate mostrano 0 (D-95)', async () => {
    const fixture = TestBed.createComponent(Mods);
    http.expectOne(MODS_URL).flush(MODS);
    await fixture.whenStable();

    const counts = Array.from(root(fixture).querySelectorAll('app-mod-table .option .count'));
    expect(counts.map((c) => c.textContent?.trim())).toEqual(['1', '0', '0']);
  });

  it('con un’analisi della Home i filtri non caricate e scartate hanno il loro numero (T-23)', async () => {
    analysis.set(
      sampleAnalysis({
        mods: {
          presentCount: 3,
          addedCount: 1,
          dlcCount: 0,
          reports: [
            { ...report('FS25_Scartata'), status: 'scartata' },
            { ...report('FS25_NonCaricata'), status: 'non-caricata' },
            { ...report('FS25_Altra'), status: 'non-caricata' },
          ],
        },
      }),
    );
    const fixture = TestBed.createComponent(Mods);
    http.expectOne(MODS_URL).flush(MODS);
    await fixture.whenStable();

    const counts = Array.from(root(fixture).querySelectorAll('app-mod-table .option .count'));
    expect(counts.map((c) => c.textContent?.trim())).toEqual(['1', '2', '1']);
  });

  describe('liste dell’analisi (T-27)', () => {
    const panelTitles = (fixture: ComponentFixture<Mods>): string[] =>
      Array.from(root(fixture).querySelectorAll('h2')).map((h) => h.textContent?.trim() ?? '');

    const tab = (fixture: ComponentFixture<Mods>, id: string): HTMLButtonElement =>
      root(fixture).querySelector(`#mod-tab-${id}`) as HTMLButtonElement;

    // Come si leggono da 600 px: il nome corto dei telefoni (D-101) non si conta
    const tabTexts = (fixture: ComponentFixture<Mods>): string[] =>
      Array.from(root(fixture).querySelectorAll('[role="tab"]')).map((element) => {
        const copy = element.cloneNode(true) as Element;
        copy.querySelector('.label-compact')?.remove();
        return copy.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      });

    const openPanels = (fixture: ComponentFixture<Mods>): string[] =>
      Array.from(root(fixture).querySelectorAll<HTMLElement>('[role="tabpanel"]'))
        .filter((panel) => !panel.hidden)
        .map((panel) => panel.id);

    async function openPage(): Promise<ComponentFixture<Mods>> {
      const fixture = TestBed.createComponent(Mods);
      http.expectOne(MODS_URL).flush(MODS);
      await fixture.whenStable();
      return fixture;
    }

    const NOT_ADDED = sampleAnalysis({
      mods: {
        presentCount: 3,
        addedCount: 1,
        dlcCount: 0,
        reports: [
          report('FS25_Problemi', { alto: 1 }),
          report('FS25_Scartata', {}, { status: 'scartata' }),
          report('FS25_NonCaricata', {}, { status: 'non-caricata' }),
        ],
      },
      conflicts: [conflict()],
    });

    it('si apre su «Elenco», con le altre sezioni nelle loro schede (D-99)', async () => {
      analysis.set(sampleAnalysis());
      const fixture = await openPage();

      expect(openPanels(fixture)).toEqual(['mod-panel-elenco']);
      expect(tab(fixture, 'elenco').getAttribute('aria-selected')).toBe('true');
      expect(panelTitles(fixture)).toEqual([
        'Elenco delle mod',
        'Mod con problemi',
        'Possibili conflitti',
        'Mod non aggiunte alla partita',
      ]);
    });

    it('ogni scheda ha il suo numero: attive, mod con problemi, indizi e non aggiunte', async () => {
      analysis.set(NOT_ADDED);
      const fixture = await openPage();

      expect(tabTexts(fixture)).toEqual([
        'Elenco 1',
        'Problemi 1',
        'Conflitti 1',
        'Non aggiunte 2',
      ]);
      expect(tab(fixture, 'non-aggiunte').querySelector('.label-compact')?.textContent).toBe(
        'Escluse',
      );
    });

    it('prima del feed «Elenco» mostra «—» e, senza analisi, le altre schede 0 (D-95)', async () => {
      const fixture = TestBed.createComponent(Mods);
      await fixture.whenStable();

      expect(tabTexts(fixture)).toEqual([
        'Elenco —',
        'Problemi 0',
        'Conflitti 0',
        'Non aggiunte 0',
      ]);
      http.expectOne(MODS_URL).flush(MODS);
    });

    it('senza analisi le tre schede dell’analisi rimandano alla Home, e la tabella resta', async () => {
      const fixture = await openPage();

      expect(panelTitles(fixture)).toHaveLength(4);
      for (const id of ['problemi', 'conflitti', 'non-aggiunte']) {
        const panel = root(fixture).querySelector(`#mod-panel-${id}`);
        expect(panel?.querySelector('.empty')?.textContent).toContain(
          'Nessuna analisi: usa «Analizza log» nella Home',
        );
        expect(panel?.querySelector('a.btn')?.getAttribute('href')).toBe('/');
      }
      expect(root(fixture).querySelector('app-mod-issues')).toBeNull();
      expect(root(fixture).querySelector('#mod-panel-elenco tbody .name')).not.toBeNull();
    });

    it('cambiando scheda si vede solo la sua sezione, e le ricerche restano', async () => {
      analysis.set(NOT_ADDED);
      const fixture = await openPage();
      const search = root(fixture).querySelector('#mod-search') as HTMLInputElement;
      search.value = 'prova';
      search.dispatchEvent(new Event('input'));

      tab(fixture, 'conflitti').click();
      await fixture.whenStable();
      expect(openPanels(fixture)).toEqual(['mod-panel-conflitti']);
      expect(tab(fixture, 'conflitti').getAttribute('aria-selected')).toBe('true');

      tab(fixture, 'elenco').click();
      await fixture.whenStable();
      expect(openPanels(fixture)).toEqual(['mod-panel-elenco']);
      expect((root(fixture).querySelector('#mod-search') as HTMLInputElement).value).toBe('prova');
    });

    it('cambiando scheda torna in cima solo se la pagina era scorsa', async () => {
      const fixture = await openPage();
      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);

      tab(fixture, 'problemi').click();
      await fixture.whenStable();
      expect(openPanels(fixture)).toEqual(['mod-panel-problemi']);
      expect(scrollTo).not.toHaveBeenCalled();

      Object.defineProperty(window, 'scrollY', { configurable: true, value: 900 });
      tab(fixture, 'elenco').click();
      await fixture.whenStable();
      expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 0 });

      Object.defineProperty(window, 'scrollY', { configurable: true, value: 0 });
      scrollTo.mockRestore();
    });

    it('la scheda aperta sta nell’indirizzo, senza voci di cronologia in più (D-100)', async () => {
      const fixture = await openPage();
      const router = TestBed.inject(Router);
      const length = window.history.length;

      tab(fixture, 'conflitti').click();
      await fixture.whenStable();
      expect(router.url).toBe('/?scheda=conflitti');

      tab(fixture, 'elenco').click();
      await fixture.whenStable();
      expect(router.url).toBe('/');
      expect(window.history.length).toBe(length);
    });

    it('si apre sulla scheda scritta nell’indirizzo, come tornando dal Log (D-100)', async () => {
      await TestBed.inject(Router).navigateByUrl('/?scheda=non-aggiunte');
      const fixture = await openPage();

      expect(openPanels(fixture)).toEqual(['mod-panel-non-aggiunte']);
      expect(tab(fixture, 'non-aggiunte').getAttribute('aria-selected')).toBe('true');
    });

    it('con una scheda sconosciuta nell’indirizzo si apre «Elenco»', async () => {
      await TestBed.inject(Router).navigateByUrl('/?scheda=altro');
      const fixture = await openPage();

      expect(openPanels(fixture)).toEqual(['mod-panel-elenco']);
    });

    it('«Mod» nel menu (indirizzo senza parametro) riporta a «Elenco» (D-100)', async () => {
      const router = TestBed.inject(Router);
      await router.navigateByUrl('/?scheda=problemi');
      const fixture = await openPage();

      await router.navigateByUrl('/');
      await fixture.whenStable();

      expect(openPanels(fixture)).toEqual(['mod-panel-elenco']);
    });

    it('nelle schede dell’analisi dice da quale analisi vengono le liste: ora e file (R-05)', async () => {
      analysis.set(sampleAnalysis({ analyzedAt: new Date(2026, 10, 12, 21, 8).toISOString() }));
      const fixture = await openPage();
      const lines = Array.from(root(fixture).querySelectorAll('.analysis-info'));

      // Una in cima a ognuna delle tre schede dell'analisi, così scorre con lei (D-103); «Elenco» non l'ha
      expect(lines.map((line) => line.closest('[role="tabpanel"]')?.id)).toEqual([
        'mod-panel-problemi',
        'mod-panel-conflitti',
        'mod-panel-non-aggiunte',
      ]);
      for (const line of lines) {
        expect(line.textContent?.trim()).toBe(
          'Analisi del log delle 21:08 · log_2026-11-12_18-58-59.txt',
        );
      }
    });

    it('le liste seguono l’analisi: dopo una nuova analisi si aggiornano senza altre richieste', async () => {
      analysis.set(sampleAnalysis({ savegameRead: false }));
      const fixture = TestBed.createComponent(Mods);
      http.expectOne(MODS_URL).flush(MODS);
      await fixture.whenStable();
      expect(root(fixture).textContent).toContain('Il salvataggio non è stato letto');

      analysis.set(sampleAnalysis({ savegameRead: true }));
      await fixture.whenStable();

      expect(root(fixture).textContent).not.toContain('Il salvataggio non è stato letto');
      http.expectNone(MODS_URL);
    });
  });

  it('con la scheda nascosta aspetta che torni visibile prima di chiedere (R-04)', async () => {
    visibility = 'hidden';
    const fixture = TestBed.createComponent(Mods);
    await fixture.whenStable();
    http.expectNone(MODS_URL);

    setVisibility('visible');
    http.expectOne(MODS_URL).flush(MODS);
    // Una volta sola: tornare sulla scheda non rifà la richiesta
    setVisibility('hidden');
    setVisibility('visible');
    http.expectNone(MODS_URL);
  });

  it('se l’API risponde con un errore mostra il suo messaggio e «Riprova» rifà la richiesta', async () => {
    const fixture = TestBed.createComponent(Mods);
    http
      .expectOne(MODS_URL)
      .flush(
        { error: 'FEED_UNAVAILABLE', message: 'Il feed del server non è raggiungibile.' },
        { status: 502, statusText: 'Bad Gateway' },
      );
    await fixture.whenStable();
    expect(alertText(fixture)).toBe('Il feed del server non è raggiungibile.');

    root(fixture).querySelector<HTMLButtonElement>('.error button')?.click();
    await fixture.whenStable();
    http.expectOne(MODS_URL).flush(MODS);
    await fixture.whenStable();

    expect(root(fixture).querySelector('[role="alert"]')).toBeNull();
    expect(root(fixture).querySelector('tbody .name')?.textContent).toContain('FS25_Prova');
  });

  it('senza risposta dal sito dice di controllare la connessione', async () => {
    const fixture = TestBed.createComponent(Mods);
    http.expectOne(MODS_URL).error(new ProgressEvent('error'), { status: 0 });
    await fixture.whenStable();

    expect(alertText(fixture)).toBe('Impossibile contattare il sito: controlla la connessione.');
  });

  it('dopo 45 s senza risposta annulla la richiesta e lo dice (D-124)', async () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(Mods);
    const request = http.expectOne(MODS_URL);
    vi.advanceTimersByTime(MODS_TIMEOUT_MS);
    await fixture.whenStable();

    expect(request.cancelled).toBe(true);
    expect(alertText(fixture)).toBe('Il sito non ha risposto in tempo.');
  });

  it('con un 401 non mostra avvisi: ci pensa l’interceptor (R-02)', async () => {
    const fixture = TestBed.createComponent(Mods);
    http
      .expectOne(MODS_URL)
      .flush(
        { error: 'UNAUTHENTICATED', message: 'Accesso richiesto: effettua il login.' },
        { status: 401, statusText: 'Unauthorized' },
      );
    await fixture.whenStable();

    expect(root(fixture).querySelector('[role="alert"]')).toBeNull();
  });

  it('uscendo dalla pagina annulla la richiesta in corso', () => {
    const fixture = TestBed.createComponent(Mods);
    const request = http.expectOne(MODS_URL);
    fixture.destroy();

    expect(request.cancelled).toBe(true);
  });

  describe('Gestisci (T-51)', () => {
    async function open(): Promise<ComponentFixture<Mods>> {
      const fixture = TestBed.createComponent(Mods);
      http.expectOne(MODS_URL).flush(MODS);
      await fixture.whenStable();
      return fixture;
    }

    const manageButton = (fixture: ComponentFixture<Mods>): HTMLButtonElement | undefined =>
      Array.from(root(fixture).querySelectorAll<HTMLButtonElement>('app-mod-table button')).find(
        (button) => button.textContent?.trim() === 'Gestisci',
      );

    const note = (fixture: ComponentFixture<Mods>): string | undefined =>
      root(fixture).querySelector('app-mod-table .manage-note')?.textContent?.trim();

    it('a partita ferma in produzione c’è «Gestisci» e apre la gestione', async () => {
      status.set(serverStatus('FERMA'));
      const fixture = await open();

      expect(note(fixture)).toBeUndefined();
      manageButton(fixture)?.click();

      expect(manage.open).toHaveBeenCalledOnce();
    });

    it('con la gestione aperta al posto della tabella c’è la gestione (1B)', async () => {
      status.set(serverStatus('FERMA'));
      manage.managing.set(true);
      const fixture = await open();

      expect(root(fixture).querySelector('app-mod-manage')).not.toBeNull();
      expect(root(fixture).querySelector('app-mod-table')).toBeNull();
    });

    it('«Fine» riporta alla tabella (1B)', async () => {
      status.set(serverStatus('FERMA'));
      manage.managing.set(true);
      const fixture = await open();

      manage.managing.set(false);
      await fixture.whenStable();

      expect(root(fixture).querySelector('app-mod-manage')).toBeNull();
      expect(root(fixture).querySelector('app-mod-table')).not.toBeNull();
    });

    it('«Fine» dopo un’azione rilegge l’elenco, e intanto non mostra quello vecchio', async () => {
      status.set(serverStatus('FERMA'));
      const fixture = await open();
      manage.managing.set(true);
      manage.changes.set(1);
      await fixture.whenStable();
      // Con la gestione aperta l'«Elenco» non si vede: si legge una volta sola, all'uscita
      http.expectNone(MODS_URL);

      manage.managing.set(false);
      await fixture.whenStable();
      expect(root(fixture).querySelector('app-mod-table')?.textContent).not.toContain('FS25_Prova');

      http.expectOne(MODS_URL).flush({ ...MODS, active: [] });
      await fixture.whenStable();
      expect(root(fixture).querySelector('app-mod-table .summary')?.textContent).toContain(
        'Nessuna mod nel feed',
      );
      http.expectNone(MODS_URL);
    });

    it('«Fine» senza azioni non fa richieste', async () => {
      status.set(serverStatus('FERMA'));
      const fixture = await open();
      manage.managing.set(true);
      await fixture.whenStable();
      manage.managing.set(false);
      await fixture.whenStable();

      http.expectNone(MODS_URL);
      expect(root(fixture).querySelector('tbody .name')?.textContent).toContain('FS25_Prova');
    });

    it('se la rilettura all’uscita fallisce c’è l’errore con «Riprova», senza altri tentativi', async () => {
      status.set(serverStatus('FERMA'));
      const fixture = await open();
      manage.managing.set(true);
      manage.changes.set(1);
      manage.managing.set(false);
      await fixture.whenStable();

      http
        .expectOne(MODS_URL)
        .flush({ error: 'TIMEOUT', message: 'troppo tempo' }, { status: 504, statusText: 'x' });
      await fixture.whenStable();
      expect(alertText(fixture)).toContain('troppo tempo');
      http.expectNone(MODS_URL);
    });

    it('a partita in corso niente pulsante: c’è il motivo scritto (4A)', async () => {
      status.set(serverStatus('IN_GIOCO'));
      const fixture = await open();

      expect(manageButton(fixture)).toBeUndefined();
      expect(note(fixture)).toBe('Le mod si cambiano a partita ferma: ferma prima la partita.');
    });

    it('con il server irraggiungibile o in avvio dice perché (4A)', async () => {
      status.set(serverStatus('IRRAGGIUNGIBILE'));
      const fixture = await open();
      expect(note(fixture)).toBe('Il server non risponde: nessuna modifica alle mod.');

      status.set(serverStatus('IN_AVVIO'));
      await fixture.whenStable();
      expect(note(fixture)).toBe('La partita si sta avviando: le mod si cambiano a partita ferma.');
    });

    it('con lo stato vecchio non si offre la gestione e lo si dice (R-05, P-09)', async () => {
      status.set(serverStatus('FERMA'));
      stale.set(true);
      const fixture = await open();

      expect(manageButton(fixture)).toBeUndefined();
      expect(note(fixture)).toBe('Nessuna modifica alle mod su dati non aggiornati.');
    });

    it('fuori dalla produzione e senza stato non c’è né pulsante né nota (D-110)', async () => {
      const fixture = await open();
      expect(manageButton(fixture)).toBeUndefined();
      expect(note(fixture)).toBeUndefined();

      status.set(serverStatus('FERMA', false));
      await fixture.whenStable();
      expect(manageButton(fixture)).toBeUndefined();
      expect(note(fixture)).toBeUndefined();
    });
  });
});
