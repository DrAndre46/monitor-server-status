import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EnvironmentInjector, createEnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InstalledModsResponse, ModInstallResponse } from '../../../shared/api-types';
import { ModManageStore } from './mod-manage-store';
import { installedMod } from './mod-manage-store.testing';
import {
  CATALOG_TIMEOUT_MS,
  INSTALL_TIMEOUT_MS,
  ModHubStore,
  POLL_EVERY_MS,
  WAIT_LIMIT_MS,
} from './modhub-store';
import { hubCatalog, hubEntry } from './modhub-store.testing';

const CATALOG_URL = '/api/mods/catalog';
const INSTALL_URL = '/api/mods/install';
const INSTALLED_URL = '/api/mods/installed';

// Mod finte, nessun dato vero di GIANTS
const HOUSE = installedMod('FS25_House.zip');
const SILVER = installedMod('FS25_Silver.zip', { active: false });
const NEW_MOD = installedMod('FS25_Finta7.zip', { active: false, title: 'Mod finta 7' });
const ENTRY = hubEntry('7');

const CHECKED_AT = new Date(2026, 11, 15, 10, 0).toISOString();
const LATER = new Date(2026, 11, 15, 10, 5).toISOString();

function installedList(mods = [HOUSE, SILVER], checkedAt = CHECKED_AT): InstalledModsResponse {
  return { checkedAt, mods, savegameMods: ['FS25_House'] };
}

function installResponse(
  mods = [HOUSE, SILVER, NEW_MOD],
  added: string[] = ['FS25_Finta7.zip'],
): ModInstallResponse {
  return { checkedAt: LATER, mods, added };
}

describe('ModHubStore', () => {
  let http: HttpTestingController;
  let manage: ModManageStore;
  let store: ModHubStore;
  let injector: EnvironmentInjector | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    // Come nella AppShell: gli store hanno un loro injector, che si distrugge a parte
    injector = createEnvironmentInjector(
      [ModManageStore, ModHubStore],
      TestBed.inject(EnvironmentInjector),
    );
    manage = injector.get(ModManageStore);
    store = injector.get(ModHubStore);
  });

  afterEach(() => {
    injector?.destroy();
    http.verify();
    vi.useRealTimers();
  });

  // Entra in «Gestisci» (elenco di GIANTS già letto) e apre il catalogo
  function opened(entries = [ENTRY, hubEntry('8')], overrides = {}): void {
    manage.open();
    http.expectOne(INSTALLED_URL).flush(installedList());
    store.openCatalog();
    http.expectOne((req) => req.url === CATALOG_URL).flush(hubCatalog(entries, overrides));
  }

  // Scelta dal catalogo, conferma e invio: la richiesta resta aperta per il test
  function sent(): void {
    store.askEntry(ENTRY);
    store.confirm();
  }

  function installRequest(): ReturnType<HttpTestingController['expectOne']> {
    return http.expectOne(INSTALL_URL);
  }

  describe('catalogo', () => {
    it('all’inizio non c’è nulla: né catalogo, né errore, né dialogo', () => {
      expect(store.catalog()).toBeNull();
      expect(store.loading()).toBe(false);
      expect(store.error()).toBeNull();
      expect(store.dialog()).toBeNull();
      expect(store.category()).toBe(1);
      expect(store.hasPrevious()).toBe(false);
      expect(store.hasNext()).toBe(false);
    });

    it('openCatalog legge la prima pagina di «All»', () => {
      manage.open();
      http.expectOne(INSTALLED_URL).flush(installedList());
      store.openCatalog();

      expect(store.loading()).toBe(true);
      const request = http.expectOne((req) => req.url === CATALOG_URL);
      expect(request.request.params.get('category')).toBe('1');
      expect(request.request.params.get('page')).toBe('1');
      request.flush(hubCatalog([ENTRY]));

      expect(store.loading()).toBe(false);
      expect(store.error()).toBeNull();
      expect(store.catalog()?.entries).toEqual([ENTRY]);
    });

    it('rientrando nella vista il catalogo già letto non si rilegge, e durante la lettura non se ne apre un’altra', () => {
      manage.open();
      http.expectOne(INSTALLED_URL).flush(installedList());
      store.openCatalog();
      store.openCatalog();
      const request = http.expectOne((req) => req.url === CATALOG_URL);
      request.flush(hubCatalog([ENTRY]));

      store.openCatalog();
      http.expectNone((req) => req.url === CATALOG_URL);
    });

    it('chooseCategory riparte dalla prima pagina e il menu mostra la scelta subito', () => {
      opened();

      store.chooseCategory(10);
      expect(store.category()).toBe(10);
      const request = http.expectOne((req) => req.url === CATALOG_URL);
      expect(request.request.params.get('category')).toBe('10');
      expect(request.request.params.get('page')).toBe('1');
      request.flush(hubCatalog([ENTRY], { category: 10 }));

      expect(store.category()).toBe(10);
    });

    it('con la lettura fallita il menu torna alla categoria che si vede e il catalogo resta', () => {
      opened();

      store.chooseCategory(10);
      http
        .expectOne((req) => req.url === CATALOG_URL)
        .flush(
          { error: 'GIANTS_UNREACHABLE', message: 'GIANTS non risponde.' },
          { status: 502, statusText: 'Bad Gateway' },
        );

      expect(store.category()).toBe(1);
      expect(store.error()).toBe('GIANTS non risponde.');
      expect(store.catalog()?.entries.length).toBe(2);
      expect(store.loading()).toBe(false);
    });

    it('una lettura riuscita toglie l’errore di quella prima', () => {
      manage.open();
      http.expectOne(INSTALLED_URL).flush(installedList());
      store.openCatalog();
      http
        .expectOne((req) => req.url === CATALOG_URL)
        .flush({}, { status: 500, statusText: 'Errore' });
      expect(store.error()).toBe('Non sono riuscito a leggere il catalogo ModHub dal server.');

      store.reloadCatalog();
      http.expectOne((req) => req.url === CATALOG_URL).flush(hubCatalog([ENTRY]));

      expect(store.error()).toBeNull();
      expect(store.catalog()).not.toBeNull();
    });

    it('senza rete dice di controllare la connessione', () => {
      manage.open();
      http.expectOne(INSTALLED_URL).flush(installedList());
      store.openCatalog();
      http.expectOne((req) => req.url === CATALOG_URL).error(new ProgressEvent('error'));

      expect(store.error()).toBe('Impossibile contattare il sito: controlla la connessione.');
    });

    it('oltre il tempo massimo la lettura si annulla con il suo testo', () => {
      manage.open();
      http.expectOne(INSTALLED_URL).flush(installedList());
      store.openCatalog();
      http.expectOne((req) => req.url === CATALOG_URL);

      vi.advanceTimersByTime(CATALOG_TIMEOUT_MS);

      expect(store.error()).toBe(
        'Il sito non ha risposto in tempo mentre leggeva il catalogo ModHub.',
      );
      expect(store.loading()).toBe(false);
      http.match((req) => req.url === CATALOG_URL);
    });

    it('con il 401 non mostra errori: ci pensa l’interceptor, che riporta al login', () => {
      manage.open();
      http.expectOne(INSTALLED_URL).flush(installedList());
      store.openCatalog();
      http
        .expectOne((req) => req.url === CATALOG_URL)
        .flush({ error: 'UNAUTHORIZED', message: 'Accedi.' }, { status: 401, statusText: 'No' });

      expect(store.error()).toBeNull();
      expect(store.loading()).toBe(false);
    });

    it('le pagine: avanti e indietro leggono la pagina vicina della stessa categoria', () => {
      opened([ENTRY], { category: 5, page: 1, from: 1, to: 250, total: 600 });
      expect(store.hasPrevious()).toBe(false);
      expect(store.hasNext()).toBe(true);

      store.nextPage();
      const next = http.expectOne((req) => req.url === CATALOG_URL);
      expect(next.request.params.get('category')).toBe('5');
      expect(next.request.params.get('page')).toBe('2');
      next.flush(hubCatalog([ENTRY], { category: 5, page: 2, from: 251, to: 500, total: 600 }));
      expect(store.hasPrevious()).toBe(true);

      store.previousPage();
      const previous = http.expectOne((req) => req.url === CATALOG_URL);
      expect(previous.request.params.get('page')).toBe('1');
      previous.flush(hubCatalog([ENTRY], { category: 5, page: 1, from: 1, to: 250, total: 600 }));
    });

    it('all’ultima pagina non c’è un’altra pagina e nextPage non fa nulla', () => {
      opened([ENTRY], { page: 3, from: 501, to: 600, total: 600 });
      expect(store.hasNext()).toBe(false);

      store.nextPage();

      http.expectNone((req) => req.url === CATALOG_URL);
    });

    it('un solo invio alla volta: cambiare categoria durante la lettura non ne apre un’altra', () => {
      opened();

      store.chooseCategory(10);
      store.chooseCategory(5);

      http.expectOne((req) => req.url === CATALOG_URL).flush(hubCatalog([ENTRY], { category: 10 }));
    });

    it('con «Fine» il catalogo e il dialogo si dimenticano', () => {
      opened();
      store.askLink();
      TestBed.tick();

      manage.close();
      TestBed.tick();

      expect(store.catalog()).toBeNull();
      expect(store.dialog()).toBeNull();
      expect(store.category()).toBe(1);
    });
  });

  describe('mod già sul server', () => {
    it('vale l’elenco del catalogo finché «Gestisci» non ne ha uno più recente', () => {
      manage.open();
      http.expectOne(INSTALLED_URL).flush(installedList([HOUSE], CHECKED_AT));
      store.openCatalog();
      http
        .expectOne((req) => req.url === CATALOG_URL)
        .flush(hubCatalog([ENTRY], { checkedAt: LATER, installedFiles: ['FS25_Altra.zip'] }));

      expect(store.installedFiles()).toEqual(new Set(['FS25_Altra.zip']));
    });

    it('dopo una rilettura di «Gestisci» più recente vale quella', () => {
      manage.open();
      http.expectOne(INSTALLED_URL).flush(installedList([HOUSE], LATER));
      store.openCatalog();
      http
        .expectOne((req) => req.url === CATALOG_URL)
        .flush(hubCatalog([ENTRY], { checkedAt: CHECKED_AT, installedFiles: ['FS25_Altra.zip'] }));

      expect(store.installedFiles()).toEqual(new Set(['FS25_House.zip']));
    });
  });

  describe('dialogo', () => {
    beforeEach(() => opened());

    it('askEntry apre la conferma con la mod scelta (3A)', () => {
      store.askEntry(ENTRY);

      expect(store.dialog()).toMatchObject({ phase: 'confirm', entry: ENTRY, id: '7' });
    });

    it('askLink apre il campo vuoto; setLinkText riconosce il numero o il link', () => {
      store.setLinkText('99');
      expect(store.linkText()).toBe('');

      store.askLink();
      expect(store.dialog()?.phase).toBe('link');
      expect(store.linkInput()).toEqual({ ok: false, problem: 'EMPTY' });

      store.setLinkText('https://www.farming-simulator.com/mod.php?mod_id=313880&title=fs2025');
      expect(store.linkInput()).toEqual({ ok: true, id: '313880' });

      store.setLinkText('https://example.org/mod.php?mod_id=1');
      expect(store.linkInput()).toEqual({ ok: false, problem: 'OTHER_SITE' });
    });

    it('con un dialogo già aperto o durante l’attesa di 60 s non se ne apre un altro', () => {
      store.askEntry(ENTRY);
      store.askLink();
      expect(store.dialog()?.phase).toBe('confirm');

      store.dismiss();
      manage.startWait();
      store.askEntry(ENTRY);
      store.askLink();

      expect(store.dialog()).toBeNull();
    });

    it('dismiss chiude la conferma', () => {
      store.askEntry(ENTRY);

      store.dismiss();

      expect(store.dialog()).toBeNull();
    });

    it('da link non valido «Installa» non invia nulla', () => {
      store.askLink();
      store.setLinkText('non è una mod');

      store.confirm();

      http.expectNone(INSTALL_URL);
      expect(store.dialog()?.phase).toBe('link');
    });
  });

  describe('installazione', () => {
    beforeEach(() => opened());

    it('dalla conferma invia il numero, apre l’attesa di 60 s e mostra «sending»', () => {
      sent();

      expect(store.dialog()?.phase).toBe('sending');
      expect(manage.cooldownSec()).toBeGreaterThan(55);
      const request = installRequest();
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ id: '7' });
      request.flush(installResponse());
    });

    it('da link invia il numero ricavato dal link', () => {
      store.askLink();
      store.setLinkText('https://www.farming-simulator.com/mod.php?mod_id=313880&title=fs2025');

      store.confirm();

      const request = installRequest();
      expect(request.request.body).toEqual({ id: '313880' });
      request.flush(installResponse());
    });

    it('un secondo «Installa» durante l’invio non ne manda un altro', () => {
      sent();
      store.confirm();

      http.expectOne(INSTALL_URL).flush(installResponse());
    });

    it('con la mod già comparsa è fatta: l’elenco di «Gestisci» diventa quello riletto', () => {
      sent();
      installRequest().flush(installResponse());

      const dialog = store.dialog();
      expect(dialog?.phase).toBe('done');
      expect(dialog?.added).toEqual([NEW_MOD]);
      expect(manage.list()?.mods).toEqual([HOUSE, SILVER, NEW_MOD]);
      expect(manage.list()?.checkedAt).toBe(LATER);
      expect(store.installedFiles().has('FS25_Finta7.zip')).toBe(true);
    });

    it('«Chiudi» dopo il «fatto» chiude il dialogo', () => {
      sent();
      installRequest().flush(installResponse());

      store.dismiss();

      expect(store.dialog()).toBeNull();
    });

    it('senza file nuovi (added vuoto) non è un errore: si aspetta e si rilegge ogni 10 s', () => {
      sent();
      installRequest().flush(installResponse([HOUSE, SILVER], []));
      expect(store.dialog()?.phase).toBe('waiting');

      vi.advanceTimersByTime(POLL_EVERY_MS - 1000);
      http.expectNone(INSTALLED_URL);

      vi.advanceTimersByTime(1000);
      http.expectOne(INSTALLED_URL).flush(installedList([HOUSE, SILVER], LATER));
      expect(store.dialog()?.phase).toBe('waiting');

      vi.advanceTimersByTime(POLL_EVERY_MS);
      http.expectOne(INSTALLED_URL).flush(installedList([HOUSE, SILVER, NEW_MOD], LATER));

      const dialog = store.dialog();
      expect(dialog?.phase).toBe('done');
      expect(dialog?.added).toEqual([NEW_MOD]);
      expect(manage.list()?.mods).toEqual([HOUSE, SILVER, NEW_MOD]);
    });

    it('il tempo scorre dal clic: elapsedSec conta i secondi', () => {
      sent();
      expect(store.elapsedSec()).toBe(0);

      vi.advanceTimersByTime(4000);

      expect(store.elapsedSec()).toBe(4);
      installRequest().flush(installResponse());
      expect(store.elapsedSec()).toBe(0);
    });

    it('passati 3 minuti senza la mod finisce in «waited», non in errore', () => {
      sent();
      installRequest().flush(installResponse([HOUSE, SILVER], []));

      for (let elapsed = 0; elapsed < WAIT_LIMIT_MS; elapsed += POLL_EVERY_MS) {
        vi.advanceTimersByTime(POLL_EVERY_MS);
        http.match(INSTALLED_URL).forEach((req) => req.flush(installedList([HOUSE, SILVER])));
      }

      expect(store.dialog()).toMatchObject({ phase: 'waited', unchecked: false });
      vi.advanceTimersByTime(POLL_EVERY_MS * 3);
      http.expectNone(INSTALLED_URL);
    });

    it('se le ultime riletture sono fallite lo dice: non si sa se la mod è arrivata', () => {
      sent();
      installRequest().flush(installResponse([HOUSE, SILVER], []));

      for (let elapsed = 0; elapsed < WAIT_LIMIT_MS; elapsed += POLL_EVERY_MS) {
        vi.advanceTimersByTime(POLL_EVERY_MS);
        http
          .match(INSTALLED_URL)
          .forEach((req) => req.flush({}, { status: 500, statusText: 'Errore' }));
      }

      expect(store.dialog()).toMatchObject({ phase: 'waited', unchecked: true });
    });

    it('una rilettura che fallisce non ferma l’attesa', () => {
      sent();
      installRequest().flush(installResponse([HOUSE, SILVER], []));

      vi.advanceTimersByTime(POLL_EVERY_MS);
      http.expectOne(INSTALLED_URL).flush({}, { status: 500, statusText: 'Errore' });
      expect(store.dialog()?.phase).toBe('waiting');

      vi.advanceTimersByTime(POLL_EVERY_MS);
      http.expectOne(INSTALLED_URL).flush(installedList([HOUSE, SILVER, NEW_MOD]));
      expect(store.dialog()?.phase).toBe('done');
    });

    it('un 401 durante l’attesa chiude il dialogo: ci pensa l’interceptor', () => {
      sent();
      installRequest().flush(installResponse([HOUSE, SILVER], []));

      vi.advanceTimersByTime(POLL_EVERY_MS);
      http
        .expectOne(INSTALLED_URL)
        .flush({ error: 'UNAUTHORIZED', message: 'Accedi.' }, { status: 401, statusText: 'No' });

      expect(store.dialog()).toBeNull();
    });

    it('«Smetti di aspettare» chiude il dialogo e ferma le riletture, ma non l’attesa di 60 s', () => {
      sent();
      installRequest().flush(installResponse([HOUSE, SILVER], []));

      store.stopWaiting();

      expect(store.dialog()).toBeNull();
      expect(manage.cooldownSec()).toBeGreaterThan(0);
      vi.advanceTimersByTime(POLL_EVERY_MS * 3);
      http.expectNone(INSTALLED_URL);
    });

    it('durante l’invio e l’attesa il dialogo non si chiude con dismiss', () => {
      sent();
      store.dismiss();
      expect(store.dialog()?.phase).toBe('sending');

      installRequest().flush(installResponse([HOUSE, SILVER], []));
      store.dismiss();
      expect(store.dialog()?.phase).toBe('waiting');

      store.stopWaiting();
    });

    it('stopWaiting vale solo durante l’attesa', () => {
      store.askEntry(ENTRY);

      store.stopWaiting();

      expect(store.dialog()?.phase).toBe('confirm');
    });

    it('«Aggiorna elenco» dopo i 3 minuti chiude il dialogo e rilegge l’elenco da GIANTS', () => {
      sent();
      installRequest().flush(installResponse([HOUSE, SILVER], []));
      for (let elapsed = 0; elapsed < WAIT_LIMIT_MS; elapsed += POLL_EVERY_MS) {
        vi.advanceTimersByTime(POLL_EVERY_MS);
        http.match(INSTALLED_URL).forEach((req) => req.flush(installedList([HOUSE, SILVER])));
      }
      expect(store.dialog()?.phase).toBe('waited');

      store.refreshList();

      expect(store.dialog()).toBeNull();
      http.expectOne(INSTALLED_URL).flush(installedList([HOUSE, SILVER, NEW_MOD], LATER));
      expect(manage.list()?.mods.length).toBe(3);
    });

    it('refreshList vale solo dopo i 3 minuti', () => {
      store.askEntry(ENTRY);

      store.refreshList();

      http.expectNone(INSTALLED_URL);
      expect(store.dialog()?.phase).toBe('confirm');
    });
  });

  describe('errori', () => {
    beforeEach(() => opened());

    // L'invio fallisce con la risposta data; lo store rilegge l'elenco in silenzio, salvo gli errori che non lo toccano
    function failWith(
      status: number,
      body: { error: string; message: string; retryAfterSec?: number },
      reloads = true,
    ): void {
      sent();
      installRequest().flush(body, { status, statusText: 'errore' });
      if (reloads) http.expectOne(INSTALLED_URL).flush(installedList());
    }

    it('un errore prima di GIANTS: dice che nulla è partito e non apre l’attesa di 60 s', () => {
      failWith(409, { error: 'STATE_CONFLICT', message: 'La partita è in corso.' });

      expect(store.dialog()).toMatchObject({
        phase: 'failed',
        message: 'La partita è in corso.',
        notSent: true,
      });
      expect(manage.cooldownSec()).toBe(0);
    });

    it('con un errore non provato dice che non si sa e lascia l’attesa di 60 s', () => {
      failWith(502, { error: 'GIANTS_UNREACHABLE', message: 'GIANTS non risponde.' });

      expect(store.dialog()).toMatchObject({ phase: 'failed', notSent: false });
      expect(manage.cooldownSec()).toBeGreaterThan(0);
    });

    it('con COOLDOWN riparte dall’attesa che dice il server e non rilegge l’elenco', () => {
      failWith(429, { error: 'COOLDOWN', message: 'Aspetta.', retryAfterSec: 42 }, false);

      expect(store.dialog()).toMatchObject({ phase: 'failed', notSent: true });
      expect(manage.cooldownSec()).toBeLessThanOrEqual(42);
      expect(manage.cooldownSec()).toBeGreaterThan(38);
    });

    it('un errore ferma l’orologio e le riletture', () => {
      failWith(502, { error: 'GIANTS_UNREACHABLE', message: 'GIANTS non risponde.' });

      vi.advanceTimersByTime(POLL_EVERY_MS * 3);

      http.expectNone(INSTALLED_URL);
      expect(store.elapsedSec()).toBe(0);
    });

    it('senza rete non dice che nulla è partito', () => {
      sent();
      installRequest().error(new ProgressEvent('error'));
      http.expectOne(INSTALLED_URL).flush(installedList());

      expect(store.dialog()).toMatchObject({ phase: 'failed', notSent: false });
      expect(store.dialog()?.message).toContain('Non so se la modifica è arrivata');
    });

    it('oltre il tempo massimo l’invio si annulla con il suo testo', () => {
      sent();
      installRequest();

      vi.advanceTimersByTime(INSTALL_TIMEOUT_MS);
      http.expectOne(INSTALLED_URL).flush(installedList());

      expect(store.dialog()?.phase).toBe('failed');
      expect(store.dialog()?.message).toContain('Il sito non ha risposto in tempo');
    });

    it('il 401 chiude il dialogo senza avvisi: ci pensa l’interceptor', () => {
      sent();
      installRequest().flush(
        { error: 'UNAUTHORIZED', message: 'Accedi.' },
        { status: 401, statusText: 'No' },
      );

      expect(store.dialog()).toBeNull();
    });

    it('«Chiudi» dopo l’errore chiude il dialogo', () => {
      failWith(409, { error: 'STATE_CONFLICT', message: 'La partita è in corso.' });

      store.dismiss();

      expect(store.dialog()).toBeNull();
    });
  });
});
