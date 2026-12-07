import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EnvironmentInjector, createEnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COMMAND_COOLDOWN_SEC,
  COMMAND_HOLD_MS,
  COMMAND_TIMEOUT_MS,
  CommandStore,
  type DialogCommand,
} from './command-store';

const URLS: Record<DialogCommand, string> = {
  stop: '/api/server/stop',
  restart: '/api/server/restart',
};

describe('CommandStore', () => {
  let http: HttpTestingController;
  let store: CommandStore;
  let injector: EnvironmentInjector | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    // Come nella AppShell: lo store ha un suo injector, che si distrugge a parte
    injector = createEnvironmentInjector([CommandStore], TestBed.inject(EnvironmentInjector));
    store = injector.get(CommandStore);
  });

  afterEach(() => {
    injector?.destroy();
    http.verify();
    vi.useRealTimers();
  });

  // Conferma e risponde con un errore dell'API nella forma { error, message, retryAfterSec }
  function failWith(
    command: DialogCommand,
    status: number,
    body: { error: string; message: string; retryAfterSec?: number },
  ): void {
    store.ask(command);
    store.confirm();
    http.expectOne(URLS[command]).flush(body, { status, statusText: 'errore' });
  }

  it('all’inizio non c’è nessun dialogo e nessuna attesa', () => {
    expect(store.dialog()).toBeNull();
    expect(store.cooldownSec()).toBe(0);
  });

  it('ask apre la conferma senza inviare nulla', () => {
    store.ask('stop');

    expect(store.dialog()).toEqual({
      command: 'stop',
      phase: 'confirm',
      message: null,
      notSent: false,
    });
    http.expectNone(URLS.stop);
  });

  it('ask non fa nulla con un dialogo già aperto', () => {
    store.ask('stop');
    store.ask('restart');

    expect(store.dialog()?.command).toBe('stop');
  });

  it('dismiss chiude la conferma senza inviare nulla né aprire l’attesa', () => {
    store.ask('restart');
    store.dismiss();

    expect(store.dialog()).toBeNull();
    expect(store.cooldownSec()).toBe(0);
    http.expectNone(URLS.restart);
  });

  it('confirm senza una conferma aperta non invia nulla', () => {
    store.confirm();

    http.expectNone(URLS.stop);
    http.expectNone(URLS.restart);
  });

  it.each(['stop', 'restart'] as const)(
    '%s: confirm fa una POST senza corpo e il dialogo resta aperto fino all’esito',
    (command) => {
      store.ask(command);
      store.confirm();

      const request = http.expectOne(URLS[command]);
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toBeNull();
      expect(store.dialog()?.phase).toBe('sending');
      expect(store.sending()).toBe(true);

      request.flush(null, { status: 204, statusText: 'No Content' });

      expect(store.dialog()).toEqual({ command, phase: 'done', message: null, notSent: false });
      expect(store.sending()).toBe(false);
    },
  );

  it('un secondo confirm durante l’invio non manda un’altra richiesta', () => {
    store.ask('stop');
    store.confirm();
    store.confirm();

    http.expectOne(URLS.stop);
  });

  it('durante l’invio il dialogo non si chiude, a invio finito sì', () => {
    store.ask('stop');
    store.confirm();
    store.dismiss();
    expect(store.dialog()?.phase).toBe('sending');

    http.expectOne(URLS.stop).flush(null, { status: 204, statusText: 'No Content' });
    store.dismiss();

    expect(store.dialog()).toBeNull();
  });

  describe('attesa di 60 s (D-112)', () => {
    it('parte dal clic e scende un secondo alla volta', () => {
      store.ask('stop');
      store.confirm();

      expect(store.cooldownSec()).toBe(COMMAND_COOLDOWN_SEC);
      vi.advanceTimersByTime(1000);
      expect(store.cooldownSec()).toBe(COMMAND_COOLDOWN_SEC - 1);

      http.expectOne(URLS.stop).flush(null, { status: 204, statusText: 'No Content' });
      vi.advanceTimersByTime(59_000);
      expect(store.cooldownSec()).toBe(0);
    });

    it('durante l’attesa ask non apre nulla; poi sì', () => {
      store.ask('stop');
      store.confirm();
      http.expectOne(URLS.stop).flush(null, { status: 204, statusText: 'No Content' });
      store.dismiss();

      store.ask('restart');
      expect(store.dialog()).toBeNull();

      vi.advanceTimersByTime(COMMAND_COOLDOWN_SEC * 1000);
      store.ask('restart');
      expect(store.dialog()?.command).toBe('restart');
    });
  });

  describe('attesa dello stato nuovo dopo un comando riuscito (D-114)', () => {
    // Come i pulsanti: lo store sa lo stato del server perché glielo dicono a ogni aggiornamento
    function succeed(command: DialogCommand = 'stop'): void {
      store.ask(command);
      store.confirm();
      http.expectOne(URLS[command]).flush(null, { status: 204, statusText: 'No Content' });
      store.dismiss();
    }

    it('all’inizio non c’è nessuna attesa', () => {
      expect(store.holding()).toBe(false);
    });

    it('dopo un comando riuscito i pulsanti restano spenti anche finiti i 60 s', () => {
      store.observeState('IN_GIOCO');
      succeed();

      expect(store.holding()).toBe(true);
      vi.advanceTimersByTime(COMMAND_COOLDOWN_SEC * 1000);
      expect(store.cooldownSec()).toBe(0);
      expect(store.holding()).toBe(true);
      store.ask('stop');
      expect(store.dialog()).toBeNull();
    });

    it('lo stesso stato non la scioglie, uno diverso sì', () => {
      store.observeState('IN_GIOCO');
      succeed();

      store.observeState('IN_GIOCO');
      expect(store.holding()).toBe(true);

      store.observeState('FERMA');
      expect(store.holding()).toBe(false);
      vi.advanceTimersByTime(COMMAND_COOLDOWN_SEC * 1000);
      store.ask('restart');
      expect(store.dialog()?.command).toBe('restart');
    });

    it('se lo stato cambia e poi torna quello di prima, l’attesa è già finita', () => {
      store.observeState('IN_GIOCO');
      succeed('restart');

      store.observeState('IN_AVVIO');
      store.observeState('IN_GIOCO');

      expect(store.holding()).toBe(false);
    });

    it('se lo stato non cambia finisce dopo 3 minuti', () => {
      store.observeState('IN_ATTESA');
      succeed();

      vi.advanceTimersByTime(COMMAND_HOLD_MS - 1000);
      expect(store.holding()).toBe(true);
      vi.advanceTimersByTime(1000);
      expect(store.holding()).toBe(false);
      // L'orologio si ferma: niente timer che girano a vuoto
      expect(vi.getTimerCount()).toBe(0);
    });

    it('un comando fallito non apre l’attesa dello stato', () => {
      store.observeState('IN_GIOCO');
      failWith('stop', 502, { error: 'COMMAND_FAILED', message: 'Errore.' });

      expect(store.holding()).toBe(false);
    });

    it('senza uno stato noto non c’è nulla da aspettare', () => {
      succeed();

      expect(store.holding()).toBe(false);
    });
  });

  describe('errori', () => {
    it('accesso rifiutato dal pannello: messaggio dell’API, comando non inviato, attesa che resta', () => {
      failWith('stop', 502, {
        error: 'GIANTS_LOGIN_FAILED',
        message: 'Accesso al pannello del server rifiutato.',
      });

      expect(store.dialog()).toEqual({
        command: 'stop',
        phase: 'failed',
        message: 'Accesso al pannello del server rifiutato.',
        notSent: true,
      });
      // Il server ha aperto l'attesa perché è arrivato a GIANTS (D-81): il browser non riprova da solo
      expect(store.cooldownSec()).toBe(COMMAND_COOLDOWN_SEC);
    });

    it('stato incoerente: nessun accesso a GIANTS, quindi nessuna attesa', () => {
      failWith('stop', 409, { error: 'STATE_CONFLICT', message: 'La partita è già ferma.' });

      expect(store.dialog()?.message).toBe('La partita è già ferma.');
      expect(store.dialog()?.notSent).toBe(true);
      expect(store.cooldownSec()).toBe(0);
    });

    it.each(['FORBIDDEN_ORIGIN', 'COMMANDS_DISABLED', 'FEED_UNAVAILABLE'])(
      '%s: nessuna attesa e comando non inviato',
      (error) => {
        failWith('restart', 403, { error, message: 'Testo dell’API.' });

        expect(store.dialog()?.phase).toBe('failed');
        expect(store.dialog()?.notSent).toBe(true);
        expect(store.cooldownSec()).toBe(0);
      },
    );

    it('attesa già in corso (pagina ricaricata): riparte dal tempo del server', () => {
      failWith('stop', 429, {
        error: 'COOLDOWN',
        message: 'Un comando è appena stato inviato: attendi prima di darne un altro.',
        retryAfterSec: 42,
      });

      expect(store.dialog()?.notSent).toBe(true);
      expect(store.cooldownSec()).toBe(42);
    });

    it('comando non confermato dal server: non si dice che non è partito', () => {
      failWith('stop', 502, {
        error: 'COMMAND_FAILED',
        message: 'Il server non ha confermato il comando: controlla lo stato prima di riprovare.',
      });

      expect(store.dialog()?.phase).toBe('failed');
      expect(store.dialog()?.notSent).toBe(false);
      expect(store.cooldownSec()).toBe(COMMAND_COOLDOWN_SEC);
    });

    it('timeout del server (504): il testo dell’API, senza dire che non è partito', () => {
      failWith('restart', 504, {
        error: 'TIMEOUT',
        message:
          'Il server non ha risposto in tempo: il comando potrebbe essere partito lo stesso.',
      });

      expect(store.dialog()?.message).toContain('potrebbe essere partito lo stesso');
      expect(store.dialog()?.notSent).toBe(false);
    });

    it('rete assente: dice di controllare lo stato, senza affermare che il comando non è arrivato', () => {
      store.ask('stop');
      store.confirm();
      http.expectOne(URLS.stop).error(new ProgressEvent('error'), { status: 0 });

      const dialog = store.dialog();
      expect(dialog?.phase).toBe('failed');
      expect(dialog?.message).toContain('controlla la connessione');
      expect(dialog?.message).toContain('guarda lo stato prima di riprovare');
      expect(dialog?.notSent).toBe(false);
    });

    it('nessuna risposta in 30 s: il comando potrebbe essere partito', () => {
      store.ask('stop');
      store.confirm();
      http.expectOne(URLS.stop);

      vi.advanceTimersByTime(COMMAND_TIMEOUT_MS);

      expect(store.dialog()?.phase).toBe('failed');
      expect(store.dialog()?.message).toContain('potrebbe essere partito lo stesso');
      expect(store.dialog()?.notSent).toBe(false);
    });

    it('risposta senza la forma dell’API: testo generico', () => {
      store.ask('stop');
      store.confirm();
      http.expectOne(URLS.stop).flush('<html>errore</html>', { status: 500, statusText: 'KO' });

      expect(store.dialog()?.message).toBe(
        'Comando non riuscito: controlla lo stato prima di riprovare.',
      );
    });

    it('401: il dialogo si chiude, di avvisi se ne occupa l’interceptor', () => {
      store.ask('stop');
      store.confirm();
      http
        .expectOne(URLS.stop)
        .flush(
          { error: 'UNAUTHENTICATED', message: 'Accesso richiesto.' },
          { status: 401, statusText: 'Unauthorized' },
        );

      expect(store.dialog()).toBeNull();
    });

    it('dopo un errore si può chiudere il dialogo', () => {
      failWith('stop', 502, { error: 'COMMAND_FAILED', message: 'Errore.' });
      store.dismiss();

      expect(store.dialog()).toBeNull();
    });
  });

  it('distruggendo lo store la richiesta in corso si annulla e i timer si fermano', () => {
    store.ask('stop');
    store.confirm();
    const request = http.expectOne(URLS.stop);

    injector?.destroy();
    injector = undefined;

    expect(request.cancelled).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
