import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogAnalysis, ModsResponse } from '../../../shared/api-types';
import { AnalysisStore } from '../core/analysis-store';
import { report, sampleAnalysis } from '../core/analysis.testing';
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

// jsdom non cambia mai la visibilità della scheda: la si imposta a mano e si avvisa come il browser
let visibility: DocumentVisibilityState = 'visible';

function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('Mods', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    analysis.set(null);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        // I link al Log e alla Home (RouterLink) hanno bisogno del router
        provideRouter([]),
        { provide: AnalysisStore, useValue: { analysis } },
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

    const counts = Array.from(root(fixture).querySelectorAll('.option .count'));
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

    const counts = Array.from(root(fixture).querySelectorAll('.option .count'));
    expect(counts.map((c) => c.textContent?.trim())).toEqual(['1', '2', '1']);
  });

  describe('liste dell’analisi (T-27)', () => {
    const panelTitles = (fixture: ComponentFixture<Mods>): string[] =>
      Array.from(root(fixture).querySelectorAll('h2')).map((h) => h.textContent?.trim() ?? '');

    it('senza analisi mostra un solo avviso con il link alla Home, e la tabella resta', async () => {
      const fixture = TestBed.createComponent(Mods);
      http.expectOne(MODS_URL).flush(MODS);
      await fixture.whenStable();

      expect(root(fixture).querySelector('.empty')?.textContent).toContain(
        'Nessuna analisi: usa «Analizza log» nella Home',
      );
      expect(root(fixture).querySelector('a.btn')?.getAttribute('href')).toBe('/');
      expect(panelTitles(fixture)).toEqual([
        'Problemi, conflitti e mod non aggiunte',
        'Elenco delle mod',
      ]);
      expect(root(fixture).querySelector('app-mod-issues')).toBeNull();
    });

    it('con un’analisi la tabella sta in cima, con ricerca e stato, e le liste sotto (D-96)', async () => {
      analysis.set(sampleAnalysis());
      const fixture = TestBed.createComponent(Mods);
      http.expectOne(MODS_URL).flush(MODS);
      await fixture.whenStable();

      expect(panelTitles(fixture)).toEqual([
        'Elenco delle mod',
        'Mod con problemi',
        'Possibili conflitti',
        'Mod non aggiunte alla partita',
      ]);
      expect(root(fixture).querySelector('.empty a.btn')).toBeNull();
    });

    it('la barra dei salti porta alle liste e riporta alla ricerca (D-96, D-97)', async () => {
      analysis.set(sampleAnalysis());
      const fixture = TestBed.createComponent(Mods);
      http.expectOne(MODS_URL).flush(MODS);
      await fixture.whenStable();
      // Il focus funziona solo su elementi nel documento; jsdom non scorre la pagina
      document.body.appendChild(root(fixture));
      const results = root(fixture).querySelector('.results') as HTMLElement;
      results.scrollIntoView = vi.fn();
      const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
      const jump = root(fixture).querySelector('.quick button.jump') as HTMLButtonElement;
      const back = root(fixture).querySelector('.quick button.back') as HTMLButtonElement;

      expect(jump.textContent).toContain('Problemi e conflitti');
      expect(back.getAttribute('aria-label')).toBe('Torna alla ricerca');
      jump.click();
      expect(results.scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
      expect(document.activeElement).toBe(results);

      back.click();
      expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
      expect(document.activeElement).toBe(jump);
      scrollTo.mockRestore();
      root(fixture).remove();
    });

    it('senza analisi non c’è la barra dei salti', async () => {
      const fixture = TestBed.createComponent(Mods);
      http.expectOne(MODS_URL).flush(MODS);
      await fixture.whenStable();

      expect(root(fixture).querySelector('.quick')).toBeNull();
      expect(root(fixture).querySelector('.results')).toBeNull();
    });

    it('mostra da quale analisi vengono le liste: ora e file (R-05)', async () => {
      analysis.set(sampleAnalysis({ analyzedAt: new Date(2026, 10, 12, 21, 8).toISOString() }));
      const fixture = TestBed.createComponent(Mods);
      http.expectOne(MODS_URL).flush(MODS);
      await fixture.whenStable();

      expect(root(fixture).querySelector('.analysis-info')?.textContent?.trim()).toBe(
        'Analisi del log delle 21:08 · log_2026-11-12_18-58-59.txt',
      );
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

  it('dopo 15 s senza risposta annulla la richiesta e lo dice (come D-56)', async () => {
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
});
