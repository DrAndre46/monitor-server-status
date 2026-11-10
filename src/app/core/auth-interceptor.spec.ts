import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authInterceptor } from './auth-interceptor';

const UNAUTHORIZED = { status: 401, statusText: 'Unauthorized' };

describe('authInterceptor', () => {
  let client: HttpClient;
  let http: HttpTestingController;
  let navigate: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    client = TestBed.inject(HttpClient);
    http = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  });

  afterEach(() => {
    http.verify();
  });

  it('su un 401 da una API protetta riporta al login e passa l’errore a chi ha chiamato', async () => {
    const result = firstValueFrom(client.get('/api/status'));
    http.expectOne('/api/status').flush({ error: 'UNAUTHENTICATED' }, UNAUTHORIZED);

    await expect(result).rejects.toMatchObject({ status: 401 });
    expect(navigate).toHaveBeenCalledWith('/login');
  });

  it('riconosce l’API protetta anche con una query string', async () => {
    const result = firstValueFrom(client.get('/api/mods?x=1'));
    http.expectOne('/api/mods?x=1').flush({}, UNAUTHORIZED);

    await expect(result).rejects.toBeDefined();
    expect(navigate).toHaveBeenCalledWith('/login');
  });

  it('sul login un 401 vuol dire "credenziali errate": nessun reindirizzamento', async () => {
    const result = firstValueFrom(client.post('/api/login', {}));
    http.expectOne('/api/login').flush({ error: 'INVALID_CREDENTIALS' }, UNAUTHORIZED);

    await expect(result).rejects.toMatchObject({ status: 401 });
    expect(navigate).not.toHaveBeenCalled();
  });

  it('sulla sessione un 401 lo gestisce il guard: nessun reindirizzamento', async () => {
    const result = firstValueFrom(client.get('/api/session'));
    http.expectOne('/api/session').flush({ error: 'UNAUTHENTICATED' }, UNAUTHORIZED);

    await expect(result).rejects.toBeDefined();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('gli altri errori non toccano la sessione', async () => {
    const result = firstValueFrom(client.get('/api/status'));
    http.expectOne('/api/status').flush({}, { status: 500, statusText: 'Server Error' });

    await expect(result).rejects.toMatchObject({ status: 500 });
    expect(navigate).not.toHaveBeenCalled();
  });

  it('una risposta riuscita passa invariata', async () => {
    const result = firstValueFrom(client.get('/api/status'));
    http.expectOne('/api/status').flush({ ok: true });

    expect(await result).toEqual({ ok: true });
    expect(navigate).not.toHaveBeenCalled();
  });
});
