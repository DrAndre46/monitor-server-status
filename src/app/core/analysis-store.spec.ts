import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EnvironmentInjector, createEnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogAnalysis } from '../../../shared/api-types';
import {
  ANALYSIS_COOLDOWN_SEC,
  ANALYSIS_STORAGE_KEY,
  ANALYSIS_TIMEOUT_MS,
  AnalysisStore,
} from './analysis-store';
import { sampleAnalysis } from './analysis.testing';

const URL = '/api/log/analyze';

describe('AnalysisStore', () => {
  let http: HttpTestingController;
  let injector: EnvironmentInjector | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    destroyStore();
    http.verify();
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  // Lo store vive in un injector suo, come nella AppShell: così si può provare anche la distruzione
  function createStore(): AnalysisStore {
    injector = createEnvironmentInjector([AnalysisStore], TestBed.inject(EnvironmentInjector));
    return injector.get(AnalysisStore);
  }

  function destroyStore(): void {
    injector?.destroy();
    injector = undefined;
  }

  function respond(analysis = sampleAnalysis()): void {
    http.expectOne(URL).flush(analysis);
  }

  function failWith(body: object | string, status: number, statusText: string): void {
    http.expectOne(URL).flush(body, { status, statusText });
  }

  describe('richiesta', () => {
    it('all’inizio non c’è nessuna analisi, nessun errore e il pulsante è attivo', () => {
      const store = createStore();

      expect(store.analysis()).toBeNull();
      expect(store.error()).toBeNull();
      expect(store.loading()).toBe(false);
      expect(store.cooldownSec()).toBe(0);
      http.expectNone(URL);
    });

    it('«Analizza log» manda un POST senza corpo e mostra l’avanzamento finché non risponde', () => {
      const store = createStore();
      store.analyze();

      expect(store.loading()).toBe(true);
      const request = http.expectOne(URL);
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toBeNull();

      request.flush(sampleAnalysis());
      expect(store.loading()).toBe(false);
    });

    it('espone l’analisi ricevuta e la salva in sessionStorage', () => {
      const store = createStore();
      const analysis = sampleAnalysis();
      store.analyze();
      respond(analysis);

      expect(store.analysis()).toEqual(analysis);
      expect(JSON.parse(sessionStorage.getItem(ANALYSIS_STORAGE_KEY) ?? 'null')).toEqual(analysis);
    });

    it('con una richiesta in corso un secondo clic non ne manda un’altra', () => {
      const store = createStore();
      store.analyze();
      store.analyze();

      respond();
    });

    it('un’analisi nuova prende il posto della precedente', () => {
      const store = createStore();
      store.analyze();
      respond(sampleAnalysis({ totals: { alto: 1, medio: 2, basso: 3, unclassified: 0 } }));
      vi.advanceTimersByTime(ANALYSIS_COOLDOWN_SEC * 1000);
      store.analyze();
      respond(sampleAnalysis({ totals: { alto: 9, medio: 8, basso: 7, unclassified: 0 } }));

      expect(store.analysis()?.totals.alto).toBe(9);
    });
  });

  describe('conto alla rovescia (D-07, R-40)', () => {
    it('dopo il clic il pulsante resta spento 60 s, con i secondi che scendono', () => {
      const store = createStore();
      store.analyze();
      respond();

      expect(store.cooldownSec()).toBe(60);
      vi.advanceTimersByTime(1000);
      expect(store.cooldownSec()).toBe(59);
      vi.advanceTimersByTime(58_000);
      expect(store.cooldownSec()).toBe(1);
      vi.advanceTimersByTime(1000);
      expect(store.cooldownSec()).toBe(0);
    });

    it('durante l’attesa un clic non manda nessuna richiesta', () => {
      const store = createStore();
      store.analyze();
      respond();
      vi.advanceTimersByTime(30_000);
      store.analyze();

      http.expectNone(URL);
      vi.advanceTimersByTime(30_000);
      store.analyze();
      respond();
    });

    it('l’attesa parte dal clic anche se l’analisi fallisce (il server la rinnova, D-81)', () => {
      const store = createStore();
      store.analyze();
      failWith({ error: 'LOG_UNAVAILABLE', message: 'x' }, 502, 'Bad Gateway');

      expect(store.cooldownSec()).toBe(60);
    });

    it('con un 429 riparte dai secondi del server e non mostra nessun errore', () => {
      const store = createStore();
      store.analyze();
      failWith(
        { error: 'COOLDOWN', message: 'attendi', retryAfterSec: 23.4 },
        429,
        'Too Many Requests',
      );

      expect(store.error()).toBeNull();
      expect(store.cooldownSec()).toBe(24);
      vi.advanceTimersByTime(24_000);
      expect(store.cooldownSec()).toBe(0);
    });

    it('un 429 senza secondi lascia l’attesa del clic', () => {
      const store = createStore();
      store.analyze();
      failWith({ error: 'COOLDOWN', message: 'attendi' }, 429, 'Too Many Requests');

      expect(store.error()).toBeNull();
      expect(store.cooldownSec()).toBe(60);
    });

    it('a fine attesa il timer si ferma: nessun timer resta acceso', () => {
      const store = createStore();
      store.analyze();
      respond();
      vi.advanceTimersByTime(60_000);

      expect(store.cooldownSec()).toBe(0);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('errori (R-40)', () => {
    function errorAfter(body: object | string, status: number, statusText: string): string | null {
      const store = createStore();
      store.analyze();
      failWith(body, status, statusText);
      return store.error();
    }

    it('login rifiutato: dice che il pannello ha rifiutato l’accesso e che il sito funziona', () => {
      const message = errorAfter(
        { error: 'GIANTS_LOGIN_FAILED', message: 'x' },
        502,
        'Bad Gateway',
      );

      expect(message).toContain('pannello del server GIANTS ha rifiutato l’accesso');
      expect(message).toContain('Il sito funziona');
    });

    it('log non raggiungibile: dice che il sito funziona', () => {
      const message = errorAfter({ error: 'LOG_UNAVAILABLE', message: 'x' }, 502, 'Bad Gateway');

      expect(message).toContain('log del server non è raggiungibile');
      expect(message).toContain('Il sito funziona');
    });

    it('timeout del server (504)', () => {
      const message = errorAfter({ error: 'TIMEOUT', message: 'x' }, 504, 'Gateway Timeout');

      expect(message).toBe('Il server non ha risposto in tempo. Riprova tra poco.');
    });

    it('nessuna risposta: rete assente', () => {
      const store = createStore();
      store.analyze();
      http.expectOne(URL).error(new ProgressEvent('error'));

      expect(store.error()).toBe('Impossibile contattare il sito: controlla la connessione.');
    });

    it('dopo 30 s senza risposta la richiesta si annulla e conta come un errore', () => {
      const store = createStore();
      store.analyze();
      http.expectOne(URL);
      vi.advanceTimersByTime(ANALYSIS_TIMEOUT_MS);

      expect(store.error()).toContain('troppo tempo');
      expect(store.loading()).toBe(false);
    });

    it('un errore sconosciuto usa il messaggio dell’API, uno senza forma un testo generico', () => {
      expect(
        errorAfter({ error: 'INTERNAL', message: 'Errore del sito.' }, 500, 'Server Error'),
      ).toBe('Errore del sito.');
      destroyStore();
      expect(errorAfter('<html>Bad Gateway</html>', 502, 'Bad Gateway')).toBe(
        'Analisi non riuscita: riprova tra poco.',
      );
    });

    it('un 401 non mostra nessun avviso: se ne occupa l’interceptor', () => {
      expect(
        errorAfter({ error: 'UNAUTHENTICATED', message: 'x' }, 401, 'Unauthorized'),
      ).toBeNull();
    });

    it('dopo un errore resta visibile l’analisi precedente', () => {
      const store = createStore();
      const first = sampleAnalysis();
      store.analyze();
      respond(first);
      vi.advanceTimersByTime(60_000);
      store.analyze();
      failWith({ error: 'LOG_UNAVAILABLE', message: 'x' }, 502, 'Bad Gateway');

      expect(store.error()).not.toBeNull();
      expect(store.analysis()).toEqual(first);
      expect(JSON.parse(sessionStorage.getItem(ANALYSIS_STORAGE_KEY) ?? 'null')).toEqual(first);
    });

    it('un nuovo tentativo toglie l’errore precedente', () => {
      const store = createStore();
      store.analyze();
      failWith({ error: 'LOG_UNAVAILABLE', message: 'x' }, 502, 'Bad Gateway');
      vi.advanceTimersByTime(60_000);
      store.analyze();

      expect(store.error()).toBeNull();
      respond();
    });
  });

  describe('sessionStorage (R-14)', () => {
    it('una nuova copia dello store riprende l’ultima analisi, come dopo un ricaricamento', () => {
      const analysis = sampleAnalysis();
      sessionStorage.setItem(ANALYSIS_STORAGE_KEY, JSON.stringify(analysis));

      expect(createStore().analysis()).toEqual(analysis);
    });

    it('un testo rovinato o di un’altra forma si ignora e si cancella', () => {
      for (const saved of ['{non è json', '{"analyzedAt":1}', 'null', '[]']) {
        sessionStorage.setItem(ANALYSIS_STORAGE_KEY, saved);
        expect(createStore().analysis()).toBeNull();
        expect(sessionStorage.getItem(ANALYSIS_STORAGE_KEY)).toBeNull();
        destroyStore();
      }
    });

    it('un’analisi salvata prima di T-26, senza savegameRead, si ignora e si cancella', () => {
      const old: Partial<LogAnalysis> = { ...sampleAnalysis() };
      delete old.savegameRead;
      sessionStorage.setItem(ANALYSIS_STORAGE_KEY, JSON.stringify(old));

      expect(createStore().analysis()).toBeNull();
      expect(sessionStorage.getItem(ANALYSIS_STORAGE_KEY)).toBeNull();
    });

    it('quando la shell si chiude (logout o 401) l’analisi salvata si cancella (D-82)', () => {
      createStore();
      sessionStorage.setItem(ANALYSIS_STORAGE_KEY, JSON.stringify(sampleAnalysis()));
      destroyStore();

      expect(sessionStorage.getItem(ANALYSIS_STORAGE_KEY)).toBeNull();
    });

    it('chiudendo la shell annulla la richiesta in corso e ferma il conto alla rovescia', () => {
      const store = createStore();
      store.analyze();
      const request = http.expectOne(URL);
      destroyStore();

      expect(request.cancelled).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
      expect(store.cooldownSec()).toBeGreaterThan(0);
    });

    it('se sessionStorage non si può usare l’analisi resta in memoria e il sito funziona', () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('storage bloccato');
      });
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('spazio finito');
      });
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new Error('storage bloccato');
      });
      const store = createStore();
      store.analyze();
      respond();

      expect(store.analysis()).not.toBeNull();
      expect(store.error()).toBeNull();
      expect(() => destroyStore()).not.toThrow();
    });
  });
});
