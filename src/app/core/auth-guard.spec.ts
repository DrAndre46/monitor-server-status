import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  GuardResult,
  RouterStateSnapshot,
  UrlTree,
  provideRouter,
} from '@angular/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authGuard } from './auth-guard';

describe('authGuard', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
  });

  // Il guard è una funzione asincrona (CanActivateFn): qui si aspetta il suo risultato
  async function runGuard(): Promise<GuardResult> {
    const route = {} as ActivatedRouteSnapshot;
    const state = { url: '/' } as RouterStateSnapshot;
    const result = TestBed.runInInjectionContext(() => authGuard(route, state));
    return result instanceof Promise ? result : (result as GuardResult);
  }

  it('lascia passare chi ha una sessione valida', async () => {
    const result = runGuard();
    http
      .expectOne('/api/session')
      .flush({ user: 'utente-finto', expiresAt: new Date(Date.now() + 60_000).toISOString() });

    expect(await result).toBe(true);
  });

  it('manda al login chi non ha una sessione', async () => {
    const result = runGuard();
    http
      .expectOne('/api/session')
      .flush({ error: 'UNAUTHENTICATED' }, { status: 401, statusText: 'Unauthorized' });

    const outcome = await result;
    expect(outcome).toBeInstanceOf(UrlTree);
    expect(String(outcome)).toBe('/login');
  });

  it('manda al login anche se il server non risponde', async () => {
    const result = runGuard();
    http.expectOne('/api/session').error(new ProgressEvent('error'));

    expect(String(await result)).toBe('/login');
  });
});
