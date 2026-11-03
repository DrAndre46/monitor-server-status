import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth-interceptor';
import { Home } from './home/home';
import { Login } from './login/login';

// Prova le rotte vere con guard e interceptor veri; solo il server è finto (HttpTestingController)
describe('rotte', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    http.verify();
  });

  const validSession = (): object => ({
    user: 'utente-finto',
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  });

  async function navigateTo(url: string): Promise<void> {
    const navigation = harness.navigateByUrl(url);
    const session = await vi.waitFor(() => http.expectOne('/api/session'));
    session.flush({ error: 'UNAUTHENTICATED' }, { status: 401, statusText: 'Unauthorized' });
    await navigation;
  }

  it('senza sessione la Home manda al login e si vede solo il login', async () => {
    await navigateTo('/');

    expect(TestBed.inject(Router).url).toBe('/login');
    expect(harness.routeDebugElement?.componentInstance).toBeInstanceOf(Login);
  });

  it('senza sessione un indirizzo sconosciuto finisce al login', async () => {
    await navigateTo('/pagina-che-non-esiste');

    expect(TestBed.inject(Router).url).toBe('/login');
  });

  it('con una sessione valida la Home si apre', async () => {
    const navigation = harness.navigateByUrl('/');
    const session = await vi.waitFor(() => http.expectOne('/api/session'));
    session.flush(validSession());
    await navigation;

    expect(TestBed.inject(Router).url).toBe('/');
    expect(harness.routeDebugElement?.componentInstance).toBeInstanceOf(Home);
  });

  it('il login si apre senza chiedere la sessione', async () => {
    await harness.navigateByUrl('/login');

    http.expectNone('/api/session');
    expect(harness.routeDebugElement?.componentInstance).toBeInstanceOf(Login);
  });
});
