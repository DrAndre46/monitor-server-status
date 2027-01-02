import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EnvironmentInjector, createEnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InstalledModsResponse, ModsActionResponse } from '../../../shared/api-types';
import {
  INSTALLED_TIMEOUT_MS,
  MOD_ACTION_TIMEOUT_MS,
  MOD_COOLDOWN_SEC,
  ModManageStore,
  technicalName,
  type ManageAction,
} from './mod-manage-store';
import { installedMod } from './mod-manage-store.testing';

const INSTALLED_URL = '/api/mods/installed';
const URLS: Record<ManageAction, string> = {
  activate: '/api/mods/activate',
  deactivate: '/api/mods/deactivate',
  delete: '/api/mods/delete',
};

// Mod finte, nessun dato vero del server. STATION è attiva e richiesta da SILO: GIANTS non la lascia toccare
const HOUSE = installedMod('FS25_House.zip');
const WARRIOR = installedMod('FS25_Warrior.zip');
const SILVER = installedMod('FS25_Silver.zip', { active: false });
const GOLD = installedMod('FS25_Gold.zip', { active: false });
const STATION = installedMod('FS25_Station.zip', { neededBy: ['FS25_Silo.zip'] });
const SIX = ['A', 'B', 'C', 'D', 'E', 'F'].map((name) =>
  installedMod(`FS25_${name}.zip`, { active: false }),
);

const CHECKED_AT = new Date(2026, 11, 11, 17, 0).toISOString();

function listOf(
  mods = [HOUSE, WARRIOR, SILVER, GOLD, STATION],
  savegameMods: string[] | null = ['FS25_House'],
): InstalledModsResponse {
  return { checkedAt: CHECKED_AT, mods, savegameMods };
}

function actionResponse(mods: ModsActionResponse['mods']): ModsActionResponse {
  return { checkedAt: new Date(2026, 11, 11, 17, 1).toISOString(), mods };
}

describe('ModManageStore', () => {
  let http: HttpTestingController;
  let store: ModManageStore;
  let injector: EnvironmentInjector | undefined;

  beforeEach(() => {
    vi.useFakeTimers();
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    // Come nella AppShell: lo store ha un suo injector, che si distrugge a parte
    injector = createEnvironmentInjector([ModManageStore], TestBed.inject(EnvironmentInjector));
    store = injector.get(ModManageStore);
  });

  afterEach(() => {
    injector?.destroy();
    http.verify();
    vi.useRealTimers();
  });

  // Entra in «Gestisci» e fa arrivare l'elenco
  function opened(response: InstalledModsResponse = listOf()): void {
    store.open();
    http.expectOne(INSTALLED_URL).flush(response);
  }

  // Sceglie le mod e apre la conferma
  function asked(action: ManageAction, files: readonly string[], file?: string): void {
    for (const name of files) store.toggle(name);
    store.ask(action, file);
  }

  function failWith(
    action: ManageAction,
    status: number,
    body: { error: string; message: string; retryAfterSec?: number },
  ): void {
    store.confirm();
    http.expectOne(URLS[action]).flush(body, { status, statusText: 'errore' });
  }

  it('all’inizio non c’è nulla: né elenco, né scelte, né dialogo, né attesa', () => {
    expect(store.managing()).toBe(false);
    expect(store.list()).toBeNull();
    expect(store.selected()).toEqual([]);
    expect(store.dialog()).toBeNull();
    expect(store.cooldownSec()).toBe(0);
  });

  it('technicalName toglie solo il .zip finale', () => {
    expect(technicalName('FS25_House.zip')).toBe('FS25_House');
    expect(technicalName('FS25_a.zip.zip')).toBe('FS25_a.zip');
    expect(technicalName('FS25_House')).toBe('FS25_House');
  });

  describe('elenco', () => {
    it('open entra in «Gestisci» e legge l’elenco da GIANTS', () => {
      store.open();

      expect(store.managing()).toBe(true);
      expect(store.loading()).toBe(true);
      http.expectOne(INSTALLED_URL).flush(listOf());

      expect(store.loading()).toBe(false);
      expect(store.error()).toBeNull();
      expect(store.list()?.mods).toEqual([HOUSE, WARRIOR, SILVER, GOLD, STATION]);
      expect(store.list()?.checkedAt).toBe(CHECKED_AT);
      expect(store.list()?.savegame).toEqual(new Set(['FS25_House']));
    });

    it('un solo invio alla volta: «Aggiorna» durante la lettura non ne apre un’altra', () => {
      store.open();
      store.load();
      store.load();

      http.expectOne(INSTALLED_URL).flush(listOf());
    });

    it('il salvataggio non letto resta null: non si inventa un elenco vuoto (P-09)', () => {
      opened(listOf([HOUSE], null));

      expect(store.list()?.savegame).toBeNull();
    });

    it('un errore dell’API mostra il suo messaggio e tiene l’elenco che c’era', () => {
      opened();
      store.load();
      http
        .expectOne(INSTALLED_URL)
        .flush(
          { error: 'GIANTS_UNAVAILABLE', message: 'GIANTS non risponde.' },
          { status: 502, statusText: 'Bad Gateway' },
        );

      expect(store.error()).toBe('GIANTS non risponde.');
      expect(store.loading()).toBe(false);
      expect(store.list()?.mods).toHaveLength(5);
    });

    it('senza risposta dal sito dice di controllare la connessione', () => {
      store.open();
      http.expectOne(INSTALLED_URL).error(new ProgressEvent('error'), { status: 0 });

      expect(store.error()).toBe('Impossibile contattare il sito: controlla la connessione.');
    });

    it('oltre il tempo massimo annulla la richiesta e lo dice', () => {
      store.open();
      const request = http.expectOne(INSTALLED_URL);
      vi.advanceTimersByTime(INSTALLED_TIMEOUT_MS);

      expect(request.cancelled).toBe(true);
      expect(store.error()).toBe(
        'Il sito non ha risposto in tempo mentre leggeva l’elenco delle mod.',
      );
      expect(store.loading()).toBe(false);
    });

    it('con un 401 non mostra avvisi: ci pensa l’interceptor (R-02)', () => {
      store.open();
      http
        .expectOne(INSTALLED_URL)
        .flush(
          { error: 'UNAUTHENTICATED', message: 'Accesso richiesto: effettua il login.' },
          { status: 401, statusText: 'Unauthorized' },
        );

      expect(store.error()).toBeNull();
    });

    it('una lettura riuscita cancella l’errore e toglie le scelte che non ci sono più', () => {
      opened();
      store.toggle(SILVER.file);
      store.toggle(GOLD.file);
      store.load();
      http.expectOne(INSTALLED_URL).flush(listOf([HOUSE, GOLD]));

      expect(store.selected()).toEqual([GOLD.file]);
      expect(store.error()).toBeNull();
    });
  });

  describe('scelte', () => {
    beforeEach(() => opened());

    it('toggle sceglie e toglie, nell’ordine in cui si è scelto', () => {
      store.toggle(GOLD.file);
      store.toggle(HOUSE.file);
      expect(store.selected()).toEqual([GOLD.file, HOUSE.file]);
      expect(store.selectedMods()).toEqual([GOLD, HOUSE]);

      store.toggle(GOLD.file);
      expect(store.selected()).toEqual([HOUSE.file]);
    });

    it('al massimo 5 mod: la sesta non si sceglie, ma si può togliere una delle cinque (D-109)', () => {
      store.close();
      store.open();
      http.expectOne(INSTALLED_URL).flush(listOf(SIX));
      for (const mod of SIX) store.toggle(mod.file);

      const files = SIX.map((mod) => mod.file);
      expect(store.selected()).toEqual(files.slice(0, 5));

      // Si toglie la prima e si sceglie la sesta
      for (const file of [...files.slice(0, 1), ...files.slice(5)]) store.toggle(file);
      expect(store.selected()).toEqual(files.slice(1));
    });

    it('una mod che l’elenco non ha non si sceglie', () => {
      store.toggle('FS25_Inventata.zip');

      expect(store.selected()).toEqual([]);
    });

    it('le scelte si dividono: le non attive si attivano, le attive e libere si disattivano', () => {
      for (const mod of [HOUSE, SILVER, WARRIOR, GOLD]) store.toggle(mod.file);

      expect(store.toActivate()).toEqual([SILVER, GOLD]);
      expect(store.toDeactivate()).toEqual([HOUSE, WARRIOR]);
    });

    it('una mod attiva richiesta da altre non si disattiva, anche se è tra le scelte', () => {
      store.toggle(STATION.file);

      expect(store.toDeactivate()).toEqual([]);
      store.ask('deactivate');
      expect(store.dialog()).toBeNull();
    });

    it('clearSelection le toglie tutte', () => {
      store.toggle(HOUSE.file);
      store.toggle(SILVER.file);
      store.clearSelection();

      expect(store.selected()).toEqual([]);
    });

    it('close esce dalla gestione e dimentica le scelte', () => {
      store.toggle(HOUSE.file);
      store.close();

      expect(store.managing()).toBe(false);
      expect(store.selected()).toEqual([]);
    });
  });

  describe('conferma', () => {
    beforeEach(() => opened());

    it('ask apre la conferma con le mod dell’azione, senza inviare nulla', () => {
      asked('deactivate', [HOUSE.file, WARRIOR.file, SILVER.file]);

      expect(store.dialog()).toEqual({
        action: 'deactivate',
        phase: 'confirm',
        mods: [HOUSE, WARRIOR],
        inSavegame: [HOUSE],
        savegameKnown: true,
        message: null,
        notSent: false,
      });
    });

    it('Attiva prende solo le scelte non attive e non segnala nulla del salvataggio che non c’entra', () => {
      asked('activate', [SILVER.file, HOUSE.file]);

      expect(store.dialog()?.mods).toEqual([SILVER]);
      expect(store.dialog()?.inSavegame).toEqual([]);
    });

    it('con il salvataggio non letto la conferma lo dice: non sa quali mod usa (P-09)', () => {
      store.close();
      opened(listOf([HOUSE, SILVER], null));
      asked('deactivate', [HOUSE.file]);

      expect(store.dialog()?.savegameKnown).toBe(false);
      expect(store.dialog()?.inSavegame).toEqual([]);
    });

    it('Elimina agisce su una mod sola, quella indicata', () => {
      store.ask('delete', SILVER.file);

      expect(store.dialog()?.action).toBe('delete');
      expect(store.dialog()?.mods).toEqual([SILVER]);
    });

    it('Elimina non apre nulla per una mod richiesta da altre o inesistente', () => {
      store.ask('delete', STATION.file);
      expect(store.dialog()).toBeNull();

      store.ask('delete', 'FS25_Inventata.zip');
      expect(store.dialog()).toBeNull();

      store.ask('delete');
      expect(store.dialog()).toBeNull();
    });

    it('senza mod su cui agire non si apre nulla', () => {
      store.toggle(SILVER.file);
      store.ask('deactivate');

      expect(store.dialog()).toBeNull();
    });

    it('con la conferma già aperta le scelte e un secondo ask non fanno nulla', () => {
      asked('activate', [SILVER.file]);
      store.toggle(GOLD.file);
      store.ask('delete', GOLD.file);

      expect(store.selected()).toEqual([SILVER.file]);
      expect(store.dialog()?.action).toBe('activate');
    });

    it('durante la lettura dell’elenco non si apre la conferma: la risposta potrebbe cambiarlo', () => {
      store.toggle(SILVER.file);
      store.load();
      store.ask('activate');

      expect(store.dialog()).toBeNull();
      http.expectOne(INSTALLED_URL).flush(listOf());
    });

    it('dismiss chiude la conferma e le scelte restano', () => {
      asked('activate', [SILVER.file]);
      store.dismiss();

      expect(store.dialog()).toBeNull();
      expect(store.selected()).toEqual([SILVER.file]);
    });
  });

  describe('invio', () => {
    beforeEach(() => opened());

    it('Attiva manda i file nell’ordine scelto, con l’attesa di 60 s dal clic', () => {
      asked('activate', [GOLD.file, SILVER.file]);
      store.confirm();

      expect(store.dialog()?.phase).toBe('sending');
      expect(store.sending()).toBe(true);
      expect(store.cooldownSec()).toBe(MOD_COOLDOWN_SEC);
      const request = http.expectOne(URLS.activate);
      expect(request.request.body).toEqual({ files: [GOLD.file, SILVER.file] });
      request.flush(actionResponse([HOUSE]));
    });

    it('Disattiva manda i file; Elimina il solo file', () => {
      asked('deactivate', [HOUSE.file]);
      store.confirm();
      const deactivate = http.expectOne(URLS.deactivate);
      expect(deactivate.request.body).toEqual({ files: [HOUSE.file] });
      deactivate.flush(actionResponse([WARRIOR]));

      store.dismiss();
      vi.advanceTimersByTime(MOD_COOLDOWN_SEC * 1000);
      store.ask('delete', WARRIOR.file);
      store.confirm();
      const remove = http.expectOne(URLS.delete);
      expect(remove.request.body).toEqual({ file: WARRIOR.file });
      remove.flush(actionResponse([]));
    });

    it('un secondo confirm durante l’invio non manda nulla', () => {
      asked('activate', [SILVER.file]);
      store.confirm();
      store.confirm();

      http.expectOne(URLS.activate).flush(actionResponse([]));
    });

    it('durante l’invio il dialogo e la gestione non si chiudono: la risposta non si perde', () => {
      asked('activate', [SILVER.file]);
      store.confirm();
      store.dismiss();
      store.close();

      expect(store.dialog()?.phase).toBe('sending');
      expect(store.managing()).toBe(true);
      http.expectOne(URLS.activate).flush(actionResponse([]));
    });

    it('un invio riuscito sostituisce l’elenco con quello riletto da GIANTS, senza altre richieste', () => {
      asked('activate', [SILVER.file, GOLD.file, HOUSE.file]);
      store.confirm();
      const reread = [HOUSE, WARRIOR, { ...SILVER, active: true }, STATION];
      http.expectOne(URLS.activate).flush(actionResponse(reread));

      expect(store.dialog()?.phase).toBe('done');
      expect(store.dialog()?.message).toBeNull();
      expect(store.list()?.mods).toEqual(reread);
      expect(store.list()?.checkedAt).toBe(actionResponse([]).checkedAt);
      // Il salvataggio non si rilegge: resta com'era
      expect(store.list()?.savegame).toEqual(new Set(['FS25_House']));
      // Le mod lavorate escono dalle scelte, le altre restano
      expect(store.selected()).toEqual([HOUSE.file]);
      // La pagina Mod sa che il suo «Elenco» è da rileggere
      expect(store.changes()).toBe(1);
      http.expectNone(INSTALLED_URL);
    });

    it('con l’attesa in corso il tempo scende ogni secondo e a 0 si può di nuovo agire', () => {
      asked('activate', [SILVER.file]);
      store.confirm();
      http
        .expectOne(URLS.activate)
        .flush(actionResponse([HOUSE, { ...SILVER, active: true }, GOLD]));
      store.dismiss();

      vi.advanceTimersByTime(1000);
      expect(store.cooldownSec()).toBe(MOD_COOLDOWN_SEC - 1);
      store.toggle(HOUSE.file);
      store.ask('deactivate');
      expect(store.dialog()).toBeNull();

      vi.advanceTimersByTime((MOD_COOLDOWN_SEC - 1) * 1000);
      expect(store.cooldownSec()).toBe(0);
      store.ask('deactivate');
      expect(store.dialog()?.action).toBe('deactivate');
    });
  });

  describe('errori', () => {
    beforeEach(() => opened());

    it('un rifiuto prima dell’invio (stato non ammesso): nessuna modifica e nessuna attesa', () => {
      asked('activate', [SILVER.file]);
      failWith('activate', 409, {
        error: 'STATE_CONFLICT',
        message: 'Le mod si cambiano a partita ferma: ferma prima la partita.',
      });

      expect(store.dialog()).toMatchObject({
        phase: 'failed',
        message: 'Le mod si cambiano a partita ferma: ferma prima la partita.',
        notSent: true,
      });
      expect(store.cooldownSec()).toBe(0);
      // L'elenco che si ha davanti può essere vecchio: lo si rilegge in silenzio
      http.expectOne(INSTALLED_URL).flush(listOf());
    });

    it('un errore dopo l’accesso a GIANTS tiene l’attesa e non afferma che nulla è partito', () => {
      asked('deactivate', [HOUSE.file]);
      failWith('deactivate', 502, {
        error: 'COMMAND_FAILED',
        message: 'GIANTS non ha confermato la modifica.',
      });

      expect(store.dialog()).toMatchObject({
        phase: 'failed',
        message: 'GIANTS non ha confermato la modifica.',
        notSent: false,
      });
      expect(store.cooldownSec()).toBe(MOD_COOLDOWN_SEC);
      // L'azione può essere riuscita lo stesso: anche l'«Elenco» della pagina Mod è da rileggere
      expect(store.changes()).toBe(1);
      http.expectOne(INSTALLED_URL).flush(listOf());
    });

    it('attesa ancora in corso per il server: riparte dal suo tempo e non rilegge l’elenco', () => {
      asked('activate', [SILVER.file]);
      failWith('activate', 429, {
        error: 'COOLDOWN',
        message: 'Attendi prima di un’altra modifica.',
        retryAfterSec: 25,
      });

      expect(store.dialog()?.notSent).toBe(true);
      expect(store.cooldownSec()).toBe(25);
      expect(store.changes()).toBe(0);
      http.expectNone(INSTALLED_URL);
    });

    it('comandi spenti o origine non ammessa: nessuna attesa e nessuna rilettura', () => {
      asked('activate', [SILVER.file]);
      failWith('activate', 403, {
        error: 'COMMANDS_DISABLED',
        message: 'I comandi funzionano solo sul sito in produzione.',
      });

      expect(store.dialog()?.notSent).toBe(true);
      expect(store.cooldownSec()).toBe(0);
      http.expectNone(INSTALLED_URL);
    });

    it('senza risposta dal sito non si sa se la modifica è arrivata, e lo si dice', () => {
      asked('activate', [SILVER.file]);
      store.confirm();
      http.expectOne(URLS.activate).error(new ProgressEvent('error'), { status: 0 });

      expect(store.dialog()?.phase).toBe('failed');
      expect(store.dialog()?.message).toContain('Non so se la modifica è arrivata');
      expect(store.dialog()?.notSent).toBe(false);
      expect(store.cooldownSec()).toBe(MOD_COOLDOWN_SEC);
      http.expectOne(INSTALLED_URL).flush(listOf());
    });

    it('oltre il tempo massimo annulla l’attesa e dice che la modifica potrebbe essere stata eseguita', () => {
      asked('activate', [SILVER.file]);
      store.confirm();
      const request = http.expectOne(URLS.activate);
      vi.advanceTimersByTime(MOD_ACTION_TIMEOUT_MS);

      expect(request.cancelled).toBe(true);
      expect(store.dialog()?.phase).toBe('failed');
      expect(store.dialog()?.message).toContain('potrebbe essere stata eseguita');
      expect(store.dialog()?.notSent).toBe(false);
      http.expectOne(INSTALLED_URL).flush(listOf());
    });

    it('con un 401 il dialogo si chiude senza avvisi: ci pensa l’interceptor (R-02)', () => {
      asked('activate', [SILVER.file]);
      store.confirm();
      http
        .expectOne(URLS.activate)
        .flush(
          { error: 'UNAUTHENTICATED', message: 'Accesso richiesto: effettua il login.' },
          { status: 401, statusText: 'Unauthorized' },
        );

      expect(store.dialog()).toBeNull();
    });

    it('dopo un errore il dialogo si chiude con «Chiudi» e le scelte restano', () => {
      asked('activate', [SILVER.file]);
      failWith('activate', 502, { error: 'COMMAND_FAILED', message: 'Non riuscito.' });
      http.expectOne(INSTALLED_URL).flush(listOf());
      store.dismiss();

      expect(store.dialog()).toBeNull();
      expect(store.selected()).toEqual([SILVER.file]);
    });
  });

  it('distruggere lo store ferma l’orologio e annulla le richieste in corso', () => {
    opened();
    asked('activate', [SILVER.file]);
    store.confirm();
    const request = http.expectOne(URLS.activate);
    injector?.destroy();
    injector = undefined;

    expect(request.cancelled).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
