import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth-interceptor';
import { Home } from './home/home';
import { Log } from './log/log';
import { Login } from './login/login';
import { Mods } from './mods/mods';
import { Players } from './players/players';
import { AppShell } from './shell/app-shell';

// Prova le rotte vere con guard e interceptor veri; solo il server è finto (HttpTestingController)
describe('rotte', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;

  beforeEach(async () => {
    // Scheda visibile: dentro la shell lo StatusStore chiede subito lo stato (T-11)
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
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
    Reflect.deleteProperty(document, 'visibilityState');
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

  it('con una sessione valida la Home si apre dentro la shell', async () => {
    const navigation = harness.navigateByUrl('/');
    const session = await vi.waitFor(() => http.expectOne('/api/session'));
    session.flush(validSession());
    await navigation;

    expect(TestBed.inject(Router).url).toBe('/');
    expect(harness.routeDebugElement?.componentInstance).toBeInstanceOf(AppShell);
    expect(harness.fixture.debugElement.query(By.directive(Home))).not.toBeNull();
    expect(harness.routeNativeElement?.querySelector('h1')?.textContent).toContain('Home');
    // Con la shell parte lo stato del server: qui basta che la richiesta ci sia
    http.expectOne('/api/status');
  });

  // È la rotta jolly a riportare alla Home gli indirizzi che non esistono (D-50)
  it('con una sessione valida un indirizzo sconosciuto riporta alla Home', async () => {
    const navigation = harness.navigateByUrl('/pagina-che-non-esiste');
    const session = await vi.waitFor(() => http.expectOne('/api/session'));
    session.flush(validSession());
    await navigation;

    expect(TestBed.inject(Router).url).toBe('/');
    expect(harness.fixture.debugElement.query(By.directive(Home))).not.toBeNull();
    http.expectOne('/api/status');
  });

  it('con una sessione valida /utenti apre la pagina Utenti online dentro la shell', async () => {
    const navigation = harness.navigateByUrl('/utenti');
    const session = await vi.waitFor(() => http.expectOne('/api/session'));
    session.flush(validSession());
    await navigation;

    expect(TestBed.inject(Router).url).toBe('/utenti');
    expect(harness.fixture.debugElement.query(By.directive(Players))).not.toBeNull();
    expect(harness.routeNativeElement?.querySelector('h1')?.textContent).toContain('Utenti online');
    http.expectOne('/api/status');
  });

  it('con una sessione valida /mod apre la pagina Mod dentro la shell e chiede le mod', async () => {
    const navigation = harness.navigateByUrl('/mod');
    const session = await vi.waitFor(() => http.expectOne('/api/session'));
    session.flush(validSession());
    await navigation;

    expect(TestBed.inject(Router).url).toBe('/mod');
    expect(harness.fixture.debugElement.query(By.directive(Mods))).not.toBeNull();
    expect(harness.routeNativeElement?.querySelector('h1')?.textContent).toContain('Mod');
    http.expectOne('/api/status');
    http.expectOne('/api/mods');
  });

  it('con una sessione valida /log?mod=… apre la pagina Log dentro la shell, senza chiedere nulla all’API', async () => {
    const navigation = harness.navigateByUrl('/log?mod=FS25_Prova');
    const session = await vi.waitFor(() => http.expectOne('/api/session'));
    session.flush(validSession());
    await navigation;

    // Il filtro per mod sta nell'indirizzo e il guard non lo toglie (D-83)
    expect(TestBed.inject(Router).url).toBe('/log?mod=FS25_Prova');
    expect(harness.fixture.debugElement.query(By.directive(Log))).not.toBeNull();
    expect(harness.routeNativeElement?.querySelector('h1')?.textContent).toContain('Log');
    // Solo la shell chiede lo stato: l'analisi viene dalla Home, la pagina Log non fa richieste
    http.expectOne('/api/status');
  });

  it('il login si apre senza chiedere la sessione', async () => {
    await harness.navigateByUrl('/login');

    http.expectNone('/api/session');
    expect(harness.routeDebugElement?.componentInstance).toBeInstanceOf(Login);
  });
});
