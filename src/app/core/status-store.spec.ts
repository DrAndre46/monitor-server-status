import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EnvironmentInjector, createEnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatusResponse } from '../../../shared/api-types';
import { POLL_INTERVAL_MS, REQUEST_TIMEOUT_MS, StatusStore } from './status-store';

const STATUS_URL = '/api/status';

// Risposta finta di /api/status: nessun dato vero del server
function fakeStatus(checkedAt: string): StatusResponse {
  return {
    state: 'IN_ATTESA',
    checkedAt,
    server: {
      name: 'Partita di prova',
      mapName: 'Mappa',
      version: '1.0',
      slotsUsed: 0,
      slotsTotal: 8,
    },
    players: [],
    activeModCount: 3,
    ping: { ms: 20, method: 'tcp' },
    startup: null,
    runningSince: null,
    notes: [],
    commandsEnabled: false,
  };
}

// jsdom non cambia mai la visibilità della scheda: la si imposta a mano e si avvisa come il browser
let visibility: DocumentVisibilityState = 'visible';

function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('StatusStore', () => {
  let http: HttpTestingController;
  let injector: EnvironmentInjector | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    destroyStore();
    http.verify();
    // Torna il getter di jsdom, definito sul prototipo di Document
    Reflect.deleteProperty(document, 'visibilityState');
    vi.useRealTimers();
  });

  // Lo store vive in un injector suo, come nella AppShell: così si può provare anche la distruzione
  function createStore(): StatusStore {
    injector = createEnvironmentInjector([StatusStore], TestBed.inject(EnvironmentInjector));
    return injector.get(StatusStore);
  }

  // Come la AppShell che si chiude dopo il logout; un injector distrutto non si distrugge due volte
  function destroyStore(): void {
    injector?.destroy();
    injector = undefined;
  }

  function respond(checkedAt = new Date().toISOString()): void {
    http.expectOne(STATUS_URL).flush(fakeStatus(checkedAt));
  }

  function failWith(body: object | string, status: number, statusText: string): void {
    http.expectOne(STATUS_URL).flush(body, { status, statusText });
  }

  describe('polling (R-04)', () => {
    it('con la scheda visibile chiede subito lo stato e lo espone', () => {
      const store = createStore();
      expect(store.loading()).toBe(true);

      respond('2026-11-04T20:22:00.000Z');

      expect(store.status()?.checkedAt).toBe('2026-11-04T20:22:00.000Z');
      expect(store.loading()).toBe(false);
      expect(store.isStale()).toBe(false);
    });

    it('ripete la richiesta ogni 60 s, non prima', () => {
      createStore();
      respond();

      vi.advanceTimersByTime(POLL_INTERVAL_MS - 1);
      http.expectNone(STATUS_URL);

      vi.advanceTimersByTime(1);
      respond();

      vi.advanceTimersByTime(POLL_INTERVAL_MS);
      respond();
    });

    it('con la scheda nascosta non fa richieste', () => {
      createStore();
      respond();

      setVisibility('hidden');
      vi.advanceTimersByTime(10 * POLL_INTERVAL_MS);

      http.expectNone(STATUS_URL);
    });

    it('tornando sulla scheda dopo più di 60 s dall’ultima richiesta aggiorna subito', () => {
      createStore();
      respond();
      setVisibility('hidden');
      vi.advanceTimersByTime(3 * POLL_INTERVAL_MS);

      setVisibility('visible');

      respond();
    });

    it('tornando sulla scheda entro 60 s aspetta che scadano i 60 s (D-55)', () => {
      createStore();
      respond();
      setVisibility('hidden');
      vi.advanceTimersByTime(20_000);

      setVisibility('visible');
      http.expectNone(STATUS_URL);

      vi.advanceTimersByTime(POLL_INTERVAL_MS - 20_000 - 1);
      http.expectNone(STATUS_URL);
      vi.advanceTimersByTime(1);
      respond();
    });

    it('i 60 s si contano anche da una richiesta fallita (P-02)', () => {
      createStore();
      failWith({ error: 'INTERNAL', message: 'Errore interno: riprova più tardi.' }, 500, 'Error');
      setVisibility('hidden');
      vi.advanceTimersByTime(30_000);

      setVisibility('visible');

      http.expectNone(STATUS_URL);
    });

    it('se la scheda è nascosta all’apertura aspetta che torni visibile', () => {
      visibility = 'hidden';
      createStore();
      vi.advanceTimersByTime(5 * POLL_INTERVAL_MS);
      http.expectNone(STATUS_URL);

      setVisibility('visible');

      respond();
    });

    it('con una richiesta in corso non ne parte un’altra, nemmeno dopo una sospensione', () => {
      createStore();
      // Come dopo la sospensione di un computer: l'orologio salta avanti, ma i timer non sono ancora scattati
      vi.setSystemTime(Date.now() + 2 * POLL_INTERVAL_MS);
      setVisibility('hidden');
      setVisibility('visible');

      // Una sola richiesta aperta: la prima, ancora senza risposta
      respond();
    });
  });

  describe('errori (R-05)', () => {
    it('se una richiesta fallisce tiene l’ultimo dato, lo segna non aggiornato e dà il messaggio del server', () => {
      const store = createStore();
      respond('2026-11-04T20:22:00.000Z');
      vi.advanceTimersByTime(POLL_INTERVAL_MS);

      const message = 'Il feed del server non è raggiungibile.';
      failWith({ error: 'FEED_UNAVAILABLE', message }, 502, 'Bad Gateway');

      expect(store.status()?.checkedAt).toBe('2026-11-04T20:22:00.000Z');
      expect(store.isStale()).toBe(true);
      expect(store.lastError()).toEqual({ message });
    });

    it('se il sito non risponde usa un messaggio in italiano sulla connessione', () => {
      const store = createStore();
      http.expectOne(STATUS_URL).error(new ProgressEvent('error'));

      expect(store.status()).toBeNull();
      expect(store.isStale()).toBe(true);
      expect(store.lastError()?.message).toContain('connessione');
    });

    it('una richiesta che non risponde entro 15 s si annulla e conta come errore (D-56)', () => {
      const store = createStore();
      respond('2026-11-04T20:22:00.000Z');
      vi.advanceTimersByTime(POLL_INTERVAL_MS);
      const request = http.expectOne(STATUS_URL);

      // 15 s esatti (D-56): i millisecondi sono scritti per esteso, così il test fissa anche il valore
      vi.advanceTimersByTime(14_999);
      expect(store.loading()).toBe(true);
      expect(request.cancelled).toBe(false);

      vi.advanceTimersByTime(1);
      expect(request.cancelled).toBe(true);
      expect(store.loading()).toBe(false);
      expect(store.isStale()).toBe(true);
      expect(store.lastError()?.message).toContain('in tempo');
      // L'ultimo dato resta (R-05)
      expect(store.status()?.checkedAt).toBe('2026-11-04T20:22:00.000Z');
    });

    it('dopo il timeout il tentativo successivo parte 60 s dopo l’inizio della richiesta', () => {
      createStore();
      http.expectOne(STATUS_URL);
      vi.advanceTimersByTime(REQUEST_TIMEOUT_MS);

      vi.advanceTimersByTime(POLL_INTERVAL_MS - REQUEST_TIMEOUT_MS - 1);
      http.expectNone(STATUS_URL);
      vi.advanceTimersByTime(1);
      respond();
    });

    it('ignora un corpo di errore che non ha la forma attesa', () => {
      const store = createStore();
      failWith('<html>Gateway Timeout</html>', 504, 'Gateway Timeout');

      expect(store.lastError()?.message).not.toContain('html');
      expect(store.lastError()?.message).toContain('Aggiornamento non riuscito');
    });

    it('un aggiornamento riuscito dopo un errore toglie «non aggiornato»', () => {
      const store = createStore();
      failWith({ error: 'INTERNAL', message: 'Errore interno: riprova più tardi.' }, 500, 'Error');
      vi.advanceTimersByTime(POLL_INTERVAL_MS);

      respond();

      expect(store.isStale()).toBe(false);
      expect(store.lastError()).toBeNull();
    });

    it('ogni errore crea un oggetto nuovo, anche con lo stesso testo, così il Toast ricompare', () => {
      const store = createStore();
      const body = { error: 'INTERNAL', message: 'Errore interno: riprova più tardi.' };
      failWith(body, 500, 'Error');
      const first = store.lastError();
      vi.advanceTimersByTime(POLL_INTERVAL_MS);

      failWith(body, 500, 'Error');

      expect(store.lastError()).toEqual(first);
      expect(store.lastError()).not.toBe(first);
    });

    it('con un 401 non segna errori: l’interceptor riporta al login (R-02)', () => {
      const store = createStore();
      failWith({ error: 'UNAUTHENTICATED', message: 'Accesso richiesto' }, 401, 'Unauthorized');

      expect(store.isStale()).toBe(false);
      expect(store.lastError()).toBeNull();
    });
  });

  describe('«Aggiorna ora» (D-55)', () => {
    it('resta bloccato per 60 s dopo ogni richiesta e mostra i secondi mancanti', () => {
      const store = createStore();
      respond();
      expect(store.cooldownSec()).toBe(60);

      vi.advanceTimersByTime(1000);
      expect(store.cooldownSec()).toBe(59);

      store.refresh();
      http.expectNone(STATUS_URL);

      vi.advanceTimersByTime(58_000);
      expect(store.cooldownSec()).toBe(1);
    });

    it('con una richiesta già in corso non ne apre un’altra, nemmeno dopo una sospensione', () => {
      const store = createStore();
      // L'orologio salta avanti di 2 minuti ma la richiesta non è ancora finita
      vi.setSystemTime(Date.now() + 2 * POLL_INTERVAL_MS);

      store.refresh();

      respond();
    });

    it('allo scadere dei 60 s parte il polling, e il conto riparte da 60', () => {
      const store = createStore();
      respond();

      vi.advanceTimersByTime(POLL_INTERVAL_MS);
      respond();

      expect(store.cooldownSec()).toBe(60);
    });

    it('se sono passati 60 s senza richieste chiede subito lo stato e fa ripartire i 60 s', () => {
      const store = createStore();
      respond();
      // Unico caso in cui il pulsante sarebbe attivo: 60 s passati senza che parta il polling
      setVisibility('hidden');
      vi.advanceTimersByTime(2 * POLL_INTERVAL_MS);

      store.refresh();
      respond();

      expect(store.cooldownSec()).toBe(60);
    });
  });

  it('distrutto lo store non fa più richieste, nemmeno tornando sulla scheda', () => {
    createStore();
    respond();

    destroyStore();
    vi.advanceTimersByTime(5 * POLL_INTERVAL_MS);
    setVisibility('hidden');
    setVisibility('visible');

    http.expectNone(STATUS_URL);
  });

  it('distrutto lo store annulla la richiesta in corso', () => {
    createStore();
    const request = http.expectOne(STATUS_URL);

    destroyStore();

    expect(request.cancelled).toBe(true);
  });
});
