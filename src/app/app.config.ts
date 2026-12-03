import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { ApplicationConfig, inject, provideBrowserGlobalErrorListeners } from '@angular/core';
import { Router, isActive, provideRouter, withViewTransitions } from '@angular/router';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth-interceptor';

// Se cambiano solo i parametri dell'indirizzo (scheda della pagina Mod, mod del Log) la pagina è la stessa
function isSamePage(router: Router): boolean {
  const target = router.currentNavigation()?.finalUrl;
  if (target === undefined) return false;
  return isActive(target, router, {
    paths: 'exact',
    matrixParams: 'exact',
    queryParams: 'ignored',
    fragment: 'ignored',
  })();
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    // C: dissolvenza tra le pagine dove il browser la supporta, senza animare il primo caricamento (D-94)
    provideRouter(
      routes,
      withViewTransitions({
        skipInitialTransition: true,
        onViewTransitionCreated: ({ transition }) => {
          if (isSamePage(inject(Router))) transition.skipTransition();
        },
      }),
    ),
    provideHttpClient(withInterceptors([authInterceptor])),
  ],
};
