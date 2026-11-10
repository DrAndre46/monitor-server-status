import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { Auth } from './auth';

// Per queste due API il 401 è una risposta normale e se ne occupa chi le chiama: sul login vuol
// dire "credenziali errate", sulla sessione vuol dire "non sei dentro" (lo gestisce il guard).
const HANDLED_BY_CALLER = ['/api/login', '/api/session'];

function isProtectedApi(url: string): boolean {
  const path = url.split('?')[0] ?? url;
  return path.startsWith('/api/') && !HANDLED_BY_CALLER.includes(path);
}

/** Un 401 da una API protetta riporta l'utente al login (R-02); l'errore arriva comunque a chi ha chiamato. */
export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const auth = inject(Auth);
  return next(request).pipe(
    catchError((error: unknown) => {
      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        isProtectedApi(request.url)
      ) {
        void auth.handleUnauthorized();
      }
      return throwError(() => error);
    }),
  );
};
