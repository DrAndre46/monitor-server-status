import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionResponse } from '../../../shared/api-types';
import { Auth } from './auth';

// Valori finti: nei test non compare nessuna credenziale vera
const FAKE_USER = 'utente-finto';
const FAKE_PASSWORD = 'password-finta-123';

function sessionIn(ms: number): SessionResponse {
  return { user: FAKE_USER, expiresAt: new Date(Date.now() + ms).toISOString() };
}

describe('Auth', () => {
  let auth: Auth;
  let http: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    auth = TestBed.inject(Auth);
    http = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  });

  afterEach(() => {
    http.verify();
  });

  describe('login', () => {
    it('invia le credenziali e, a login riuscito, legge la sessione', async () => {
      const result = auth.login(FAKE_USER, FAKE_PASSWORD);

      const login = http.expectOne('/api/login');
      expect(login.request.method).toBe('POST');
      expect(login.request.body).toEqual({ username: FAKE_USER, password: FAKE_PASSWORD });
      login.flush(null, { status: 204, statusText: 'No Content' });

      const session = await vi.waitFor(() => http.expectOne('/api/session'));
      session.flush(sessionIn(60_000));

      expect(await result).toEqual({ ok: true });
      expect(auth.session()?.user).toBe(FAKE_USER);
    });

    it('con credenziali errate restituisce il messaggio del server e non apre la sessione', async () => {
      const result = auth.login(FAKE_USER, 'sbagliata');
      http
        .expectOne('/api/login')
        .flush(
          { error: 'INVALID_CREDENTIALS', message: 'Credenziali non valide' },
          { status: 401, statusText: 'Unauthorized' },
        );

      expect(await result).toEqual({ ok: false, message: 'Credenziali non valide' });
      expect(auth.session()).toBeNull();
    });

    it('con troppi tentativi mostra il messaggio del server', async () => {
      const result = auth.login(FAKE_USER, FAKE_PASSWORD);
      const message = 'Troppi tentativi di accesso: riprova più tardi.';
      http
        .expectOne('/api/login')
        .flush(
          { error: 'TOO_MANY_ATTEMPTS', message, retryAfterSec: 600 },
          { status: 429, statusText: 'Too Many Requests' },
        );

      expect(await result).toEqual({ ok: false, message });
    });

    it('se il server non risponde usa un messaggio generico in italiano', async () => {
      const result = auth.login(FAKE_USER, FAKE_PASSWORD);
      http.expectOne('/api/login').error(new ProgressEvent('error'));

      const outcome = await result;
      expect(outcome.ok).toBe(false);
      expect(!outcome.ok && outcome.message).toContain('Riprova');
    });

    it('ignora un corpo di errore che non ha la forma attesa', async () => {
      const result = auth.login(FAKE_USER, FAKE_PASSWORD);
      http
        .expectOne('/api/login')
        .flush('<html>Bad gateway</html>', { status: 502, statusText: 'Bad Gateway' });

      const outcome = await result;
      expect(!outcome.ok && outcome.message).not.toContain('html');
      expect(outcome.ok).toBe(false);
    });

    it('se dopo il login la sessione non risulta attiva lo segnala', async () => {
      const result = auth.login(FAKE_USER, FAKE_PASSWORD);
      http.expectOne('/api/login').flush(null, { status: 204, statusText: 'No Content' });
      const session = await vi.waitFor(() => http.expectOne('/api/session'));
      session.flush({ error: 'UNAUTHENTICATED' }, { status: 401, statusText: 'Unauthorized' });

      const outcome = await result;
      expect(outcome.ok).toBe(false);
      expect(!outcome.ok && outcome.message).toContain('cookie');
    });
  });

  describe('checkSession', () => {
    it('è vero se il server riconosce la sessione', async () => {
      const check = auth.checkSession();
      http.expectOne('/api/session').flush(sessionIn(60_000));
      expect(await check).toBe(true);
    });

    it('è falso su 401 e svuota la sessione', async () => {
      const check = auth.checkSession();
      http
        .expectOne('/api/session')
        .flush({ error: 'UNAUTHENTICATED' }, { status: 401, statusText: 'Unauthorized' });
      expect(await check).toBe(false);
      expect(auth.session()).toBeNull();
    });

    it('su 401 svuota anche una sessione conosciuta ma scaduta', async () => {
      const first = auth.checkSession();
      http.expectOne('/api/session').flush(sessionIn(-1000));
      await first;
      expect(auth.session()).not.toBeNull();

      const second = auth.checkSession();
      http
        .expectOne('/api/session')
        .flush({ error: 'UNAUTHENTICATED' }, { status: 401, statusText: 'Unauthorized' });
      expect(await second).toBe(false);
      expect(auth.session()).toBeNull();
    });

    it('non rifà la richiesta finché la sessione conosciuta non è scaduta', async () => {
      const first = auth.checkSession();
      http.expectOne('/api/session').flush(sessionIn(60_000));
      await first;

      expect(await auth.checkSession()).toBe(true);
      http.expectNone('/api/session');
    });

    it('chiede di nuovo al server se la sessione conosciuta è scaduta', async () => {
      const first = auth.checkSession();
      http.expectOne('/api/session').flush(sessionIn(-1000));
      await first;

      const second = auth.checkSession();
      http.expectOne('/api/session').flush(sessionIn(60_000));
      expect(await second).toBe(true);
    });
  });

  describe('logout', () => {
    it('cancella la sessione sul server e in locale, poi va al login', async () => {
      const check = auth.checkSession();
      http.expectOne('/api/session').flush(sessionIn(60_000));
      await check;

      const done = auth.logout();
      const request = http.expectOne('/api/logout');
      expect(request.request.method).toBe('POST');
      request.flush(null, { status: 204, statusText: 'No Content' });
      await done;

      expect(auth.session()).toBeNull();
      expect(navigate).toHaveBeenCalledWith('/login');
    });

    it('se la richiesta fallisce non finge di essere usciti', async () => {
      const check = auth.checkSession();
      http.expectOne('/api/session').flush(sessionIn(60_000));
      await check;

      const done = auth.logout();
      http.expectOne('/api/logout').error(new ProgressEvent('error'));

      await expect(done).rejects.toBeDefined();
      expect(auth.session()).not.toBeNull();
      expect(navigate).not.toHaveBeenCalled();
    });
  });

  it('handleUnauthorized svuota la sessione e porta al login', async () => {
    const check = auth.checkSession();
    http.expectOne('/api/session').flush(sessionIn(60_000));
    await check;

    await auth.handleUnauthorized();

    expect(auth.session()).toBeNull();
    expect(navigate).toHaveBeenCalledWith('/login');
  });
});
