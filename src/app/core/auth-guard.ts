import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Auth } from './auth';

/** Lascia passare solo chi ha una sessione valida; gli altri vanno al login (R-02). */
export const authGuard: CanActivateFn = async () => {
  const auth = inject(Auth);
  const router = inject(Router);
  // Restituire un UrlTree (e non chiamare navigate) lascia al router la gestione del reindirizzamento
  return (await auth.checkSession()) ? true : router.createUrlTree(['/login']);
};
