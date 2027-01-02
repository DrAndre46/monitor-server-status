import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { EnvironmentInjector, createEnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InstalledModsResponse, ModsActionResponse } from '../../../shared/api-types';
import { MOD_UPLOAD_MAX_BYTES } from '../../../shared/commands';
import { BLOB_UPLOADER, type BlobUploadRequest, type BlobUploader } from './blob-upload';
import { MOD_COOLDOWN_SEC, ModManageStore } from './mod-manage-store';
import { UPLOAD_FORWARD_TIMEOUT_MS, UPLOAD_TOKEN_TIMEOUT_MS } from './mod-upload-flow';
import { installedMod } from './mod-manage-store.testing';

const INSTALLED_URL = '/api/mods/installed';
const TOKEN_URL = '/api/mods/upload-token';
const FORWARD_URL = '/api/mods/upload-forward';
const PATHNAME =
  /^mod-upload\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/FS25_New\.zip$/;

// Mod finte, nessun dato vero del server
const HOUSE = installedMod('FS25_House.zip');
const SILVER = installedMod('FS25_Silver.zip', { active: false });
const CHECKED_AT = new Date(2026, 11, 21, 12, 0).toISOString();

function listOf(): InstalledModsResponse {
  return { checkedAt: CHECKED_AT, mods: [HOUSE, SILVER], savegameMods: ['FS25_House'] };
}

function actionResponse(mods: ModsActionResponse['mods']): ModsActionResponse {
  return { checkedAt: new Date(2026, 11, 21, 12, 5).toISOString(), mods };
}

// Un file finto: il contenuto non conta, conta il nome e il peso dichiarato
function zip(name = 'FS25_New.zip', size = 84 * 1024 * 1024): File {
  const file = new File(['PK'], name, { type: 'application/zip' });
  Object.defineProperty(file, 'size', { value: size });
  return file;
}

function apiError(error: string, message: string, extra: object = {}): object {
  return { error, message, ...extra };
}

describe('ModManageStore: carica zip', () => {
  let http: HttpTestingController;
  let store: ModManageStore;
  let injector: EnvironmentInjector | undefined;
  // Il caricamento sul Blob è finto: si finisce o si rifiuta a mano, e si vede cosa ha ricevuto
  let blob: BlobUploader & ReturnType<typeof vi.fn>;
  let finishBlob: () => void;
  let failBlob: (reason: unknown) => void;

  beforeEach(() => {
    vi.useFakeTimers();
    blob = vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          finishBlob = resolve;
          failBlob = reject;
        }),
    ) as BlobUploader & ReturnType<typeof vi.fn>;
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: BLOB_UPLOADER, useValue: blob },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    injector = createEnvironmentInjector([ModManageStore], TestBed.inject(EnvironmentInjector));
    store = injector.get(ModManageStore);
  });

  afterEach(() => {
    injector?.destroy();
    http.verify();
    vi.useRealTimers();
  });

  function opened(): void {
    store.open();
    http.expectOne(INSTALLED_URL).flush(listOf());
  }

  // Sceglie il file e preme «Carica»: la richiesta del token è la prima cosa che parte
  function started(file = zip()): void {
    store.pickUpload(file);
    store.confirmUpload();
  }

  // Il token arriva e il caricamento sul Blob parte; si lascia la promessa in sospeso
  async function tokenGiven(): Promise<void> {
    http
      .expectOne(TOKEN_URL)
      .flush({ type: 'blob.generate-client-token', clientToken: 'token-finto' });
    await vi.advanceTimersByTimeAsync(0);
  }

  // Il Blob ha finito: parte l'inoltro a GIANTS
  async function blobDone(): Promise<void> {
    finishBlob();
    await vi.advanceTimersByTimeAsync(0);
  }

  describe('scelta del file', () => {
    it('senza elenco letto non apre nulla', () => {
      store.pickUpload(zip());

      expect(store.upload()).toBeNull();
    });

    it('apre la conferma con nome, peso e controlli superati', () => {
      opened();
      const file = zip();
      store.pickUpload(file);

      expect(store.upload()).toEqual({
        phase: 'confirm',
        fileName: 'FS25_New.zip',
        size: file.size,
        nameProblem: null,
        sizeProblem: null,
        percent: 0,
        uploadedSec: null,
        sendingSince: null,
        message: null,
        notSent: false,
      });
      expect(store.uploading()).toBe(false);
    });

    it('un nome non ammesso o già presente (maiuscole ignorate) si vede subito', () => {
      opened();
      store.pickUpload(zip('mod con spazi.zip'));
      expect(store.upload()?.nameProblem).toBe('invalid');
      store.dismissUpload();

      store.pickUpload(zip('fs25_HOUSE.zip'));
      expect(store.upload()?.nameProblem).toBe('taken');
    });

    it('un file vuoto o oltre il limite si vede subito', () => {
      opened();
      store.pickUpload(zip('FS25_New.zip', 0));
      expect(store.upload()?.sizeProblem).toBe('empty');
      store.dismissUpload();

      store.pickUpload(zip('FS25_New.zip', MOD_UPLOAD_MAX_BYTES + 1));
      expect(store.upload()?.sizeProblem).toBe('too-big');
    });

    it('non si apre con un altro dialogo, durante l’attesa dei 60 s o mentre l’elenco si rilegge', () => {
      opened();
      store.toggle(SILVER.file);
      store.ask('activate');
      store.pickUpload(zip());
      expect(store.upload()).toBeNull();
      store.dismiss();

      store.load();
      store.pickUpload(zip());
      expect(store.upload()).toBeNull();
      http.expectOne(INSTALLED_URL).flush(listOf());
    });

    it('«Annulla» chiude la conferma e dimentica il file', () => {
      opened();
      store.pickUpload(zip());
      store.dismissUpload();

      expect(store.upload()).toBeNull();
      store.confirmUpload();
      http.expectNone(TOKEN_URL);
    });
  });

  describe('«Carica»', () => {
    beforeEach(() => opened());

    it('con un controllo non superato non manda nulla', () => {
      store.pickUpload(zip('FS25_House.zip'));
      store.confirmUpload();

      expect(store.upload()?.phase).toBe('confirm');
      http.expectNone(TOKEN_URL);
    });

    it('chiede il token per un percorso con UUID e nome, e passa alla fase 1', () => {
      started();

      expect(store.upload()?.phase).toBe('uploading');
      expect(store.uploading()).toBe(true);
      const request = http.expectOne(TOKEN_URL);
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toMatchObject({
        type: 'blob.generate-client-token',
        payload: {
          pathname: expect.stringMatching(PATHNAME),
          clientPayload: null,
          multipart: true,
        },
      });
      request.flush({ type: 'blob.generate-client-token', clientToken: 'token-finto' });
    });

    it('un secondo «Carica» durante il caricamento non manda nulla', () => {
      started();
      store.confirmUpload();

      http.expectOne(TOKEN_URL).flush({ clientToken: 'token-finto' });
    });

    it('carica sul Blob con il token ricevuto e la percentuale è quella vera, tra 0 e 100', async () => {
      const file = zip();
      started(file);
      await tokenGiven();

      expect(blob).toHaveBeenCalledTimes(1);
      const request = blob.mock.calls[0]?.[0] as BlobUploadRequest;
      expect(request.pathname).toMatch(PATHNAME);
      expect(request.file).toBe(file);
      expect(request.clientToken).toBe('token-finto');
      expect(request.signal.aborted).toBe(false);

      request.onProgress(37.4);
      expect(store.upload()?.percent).toBe(37);
      request.onProgress(140);
      expect(store.upload()?.percent).toBe(100);
      request.onProgress(-5);
      expect(store.upload()?.percent).toBe(0);
      await blobDone();
      http.expectOne(FORWARD_URL).flush(actionResponse([]));
    });

    it('a caricamento finito chiede l’inoltro con lo stesso percorso e conta i secondi dell’invio', async () => {
      started();
      const token = http.expectOne(TOKEN_URL);
      const tokenPathname = (token.request.body as { payload: { pathname: string } }).payload
        .pathname;
      token.flush({ clientToken: 'token-finto' });
      await vi.advanceTimersByTimeAsync(9000);
      await blobDone();

      expect(store.upload()).toMatchObject({ phase: 'sending', percent: 100, uploadedSec: 9 });
      expect(store.sendingSec()).toBe(0);
      const forward = http.expectOne(FORWARD_URL);
      expect(forward.request.body).toEqual({ pathname: tokenPathname });
      await vi.advanceTimersByTimeAsync(4000);
      expect(store.sendingSec()).toBe(4);
      forward.flush(actionResponse([]));
    });
  });

  describe('esito', () => {
    beforeEach(() => opened());

    // Porta il caricamento fino alla risposta attesa di `upload-forward`
    async function forwarding(): Promise<ReturnType<HttpTestingController['expectOne']>> {
      started();
      await tokenGiven();
      await blobDone();
      return http.expectOne(FORWARD_URL);
    }

    it('riuscito: l’elenco è quello riletto da GIANTS e l’attesa dei 60 s riparte', async () => {
      const forward = await forwarding();
      const reread = [HOUSE, SILVER, installedMod('FS25_New.zip', { active: false })];
      forward.flush(actionResponse(reread));

      expect(store.upload()).toMatchObject({ phase: 'done', message: null, notSent: false });
      expect(store.uploading()).toBe(false);
      expect(store.list()?.mods).toEqual(reread);
      expect(store.list()?.checkedAt).toBe(actionResponse([]).checkedAt);
      // Il salvataggio non si rilegge: resta com'era
      expect(store.list()?.savegame).toEqual(new Set(['FS25_House']));
      expect(store.cooldownSec()).toBe(MOD_COOLDOWN_SEC);
      http.expectNone(INSTALLED_URL);
    });

    it('dopo l’esito «Chiudi» chiude il dialogo, e per 60 s non se ne apre un altro', async () => {
      (await forwarding()).flush(actionResponse([HOUSE, SILVER]));
      store.dismissUpload();

      expect(store.upload()).toBeNull();
      store.pickUpload(zip('FS25_Other.zip'));
      expect(store.upload()).toBeNull();

      await vi.advanceTimersByTimeAsync(MOD_COOLDOWN_SEC * 1000);
      expect(store.cooldownSec()).toBe(0);
      store.pickUpload(zip('FS25_Other.zip'));
      expect(store.upload()?.phase).toBe('confirm');
    });

    it('il file caricato esce dalle scelte solo se non c’è più: le altre mod scelte restano', async () => {
      store.toggle(SILVER.file);
      (await forwarding()).flush(actionResponse([HOUSE, SILVER]));

      expect(store.selected()).toEqual([SILVER.file]);
    });

    it('finita la risposta l’orologio si ferma quando l’attesa è scaduta', async () => {
      (await forwarding()).flush(actionResponse([HOUSE]));
      store.dismissUpload();
      await vi.advanceTimersByTimeAsync(MOD_COOLDOWN_SEC * 1000);

      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('errori prima dell’invio a GIANTS', () => {
    beforeEach(() => opened());

    it('un 401 sul token chiude il dialogo senza avvisi: ci pensa l’interceptor (R-02)', () => {
      started();
      http.expectOne(TOKEN_URL).flush(apiError('UNAUTHENTICATED', 'Accesso richiesto.'), {
        status: 401,
        statusText: 'Unauthorized',
      });

      expect(store.upload()).toBeNull();
      expect(store.uploading()).toBe(false);
    });

    it('caricamento non attivo sul sito: dice il motivo, nulla è partito e non c’è attesa', () => {
      started();
      http
        .expectOne(TOKEN_URL)
        .flush(
          apiError(
            'UPLOAD_NOT_CONFIGURED',
            'Il caricamento degli zip non è attivo su questo sito.',
          ),
          { status: 503, statusText: 'Service Unavailable' },
        );

      expect(store.upload()).toMatchObject({
        phase: 'failed',
        message: 'Il caricamento degli zip non è attivo su questo sito.',
        notSent: true,
      });
      expect(store.cooldownSec()).toBe(0);
      http.expectNone(INSTALLED_URL);
    });

    it('senza rete sul token: nessun file è partito', () => {
      started();
      http.expectOne(TOKEN_URL).error(new ProgressEvent('error'), { status: 0 });

      expect(store.upload()?.phase).toBe('failed');
      expect(store.upload()?.message).toBe(
        'Impossibile contattare il sito: controlla la connessione.',
      );
      expect(store.upload()?.notSent).toBe(true);
      expect(store.cooldownSec()).toBe(0);
    });

    it('il token che non arriva entro il tempo annulla la richiesta', () => {
      started();
      const request = http.expectOne(TOKEN_URL);
      vi.advanceTimersByTime(UPLOAD_TOKEN_TIMEOUT_MS);

      expect(request.cancelled).toBe(true);
      expect(store.upload()).toMatchObject({ phase: 'failed', notSent: true });
    });

    it('il Blob che si interrompe: nessun inoltro e nessuna attesa, e il dialogo dice che nulla è arrivato a GIANTS', async () => {
      started();
      await tokenGiven();
      failBlob(new Error('rete caduta'));
      await vi.advanceTimersByTimeAsync(0);

      expect(store.upload()).toMatchObject({ phase: 'failed', notSent: true });
      expect(store.upload()?.message).toBe(
        'Il caricamento sul sito non è riuscito: controlla la connessione e riprova.',
      );
      expect(store.cooldownSec()).toBe(0);
      http.expectNone(FORWARD_URL);
      http.expectNone(INSTALLED_URL);
    });

    it('dopo un errore si chiude con «Chiudi» e si può scegliere di nuovo un file', () => {
      started();
      http.expectOne(TOKEN_URL).error(new ProgressEvent('error'), { status: 0 });
      store.dismissUpload();

      expect(store.upload()).toBeNull();
      store.pickUpload(zip());
      expect(store.upload()?.phase).toBe('confirm');
    });
  });

  describe('errori dell’invio a GIANTS', () => {
    beforeEach(() => opened());

    async function forwarding(): Promise<ReturnType<HttpTestingController['expectOne']>> {
      started();
      await tokenGiven();
      await blobDone();
      return http.expectOne(FORWARD_URL);
    }

    it('partita non ferma: nessun file inviato, nessuna attesa, e si rilegge l’elenco', async () => {
      (await forwarding()).flush(
        apiError('STATE_CONFLICT', 'Le mod si cambiano a partita ferma: ferma prima la partita.'),
        { status: 409, statusText: 'Conflict' },
      );

      expect(store.upload()).toMatchObject({
        phase: 'failed',
        message: 'Le mod si cambiano a partita ferma: ferma prima la partita.',
        notSent: true,
      });
      expect(store.cooldownSec()).toBe(0);
      http.expectOne(INSTALLED_URL).flush(listOf());
    });

    it('attesa ancora in corso per il server: riparte dal suo tempo e non rilegge l’elenco', async () => {
      (await forwarding()).flush(
        apiError('COOLDOWN', 'Attendi prima di un’altra modifica.', { retryAfterSec: 25 }),
        { status: 429, statusText: 'Too Many Requests' },
      );

      expect(store.upload()?.notSent).toBe(true);
      expect(store.cooldownSec()).toBe(25);
      http.expectNone(INSTALLED_URL);
    });

    it('un errore dopo l’accesso a GIANTS tiene l’attesa e non afferma che nulla è partito', async () => {
      (await forwarding()).flush(
        apiError('COMMAND_FAILED', 'GIANTS non ha confermato il caricamento.'),
        { status: 502, statusText: 'Bad Gateway' },
      );

      expect(store.upload()).toMatchObject({
        phase: 'failed',
        message: 'GIANTS non ha confermato il caricamento.',
        notSent: false,
      });
      expect(store.cooldownSec()).toBe(MOD_COOLDOWN_SEC);
      http.expectOne(INSTALLED_URL).flush(listOf());
    });

    it('senza risposta dal sito non si sa se il file è arrivato, e lo si dice', async () => {
      (await forwarding()).error(new ProgressEvent('error'), { status: 0 });

      expect(store.upload()?.phase).toBe('failed');
      expect(store.upload()?.message).toContain('Non so se il file è arrivato');
      expect(store.upload()?.notSent).toBe(false);
      expect(store.cooldownSec()).toBe(MOD_COOLDOWN_SEC);
      http.expectOne(INSTALLED_URL).flush(listOf());
    });

    it('oltre il tempo massimo annulla l’attesa e dice che il file potrebbe essere arrivato', async () => {
      const forward = await forwarding();
      await vi.advanceTimersByTimeAsync(UPLOAD_FORWARD_TIMEOUT_MS);

      expect(forward.cancelled).toBe(true);
      expect(store.upload()?.phase).toBe('failed');
      expect(store.upload()?.message).toContain('potrebbe essere arrivato');
      expect(store.upload()?.notSent).toBe(false);
      http.expectOne(INSTALLED_URL).flush(listOf());
    });

    it('con un 401 il dialogo si chiude senza avvisi', async () => {
      (await forwarding()).flush(apiError('UNAUTHENTICATED', 'Accesso richiesto.'), {
        status: 401,
        statusText: 'Unauthorized',
      });

      expect(store.upload()).toBeNull();
      http.expectNone(INSTALLED_URL);
    });
  });

  describe('durante il caricamento', () => {
    beforeEach(() => opened());

    it('il dialogo e la gestione non si chiudono: la risposta non si perde', async () => {
      started();
      await tokenGiven();
      store.dismissUpload();
      store.close();

      expect(store.upload()?.phase).toBe('uploading');
      expect(store.managing()).toBe(true);
      await blobDone();
      store.dismissUpload();
      store.close();
      expect(store.upload()?.phase).toBe('sending');
      http.expectOne(FORWARD_URL).flush(actionResponse([]));
    });

    it('le mod dell’elenco non si scelgono e le azioni non si aprono', async () => {
      started();
      await tokenGiven();
      store.toggle(SILVER.file);
      store.ask('activate');

      expect(store.selected()).toEqual([]);
      expect(store.dialog()).toBeNull();
      await blobDone();
      http.expectOne(FORWARD_URL).flush(actionResponse([]));
    });

    it('«Fine» dopo l’esito chiude anche il dialogo del caricamento', async () => {
      started();
      await tokenGiven();
      await blobDone();
      http.expectOne(FORWARD_URL).flush(actionResponse([HOUSE]));
      store.close();

      expect(store.managing()).toBe(false);
      expect(store.upload()).toBeNull();
    });

    it('distruggere lo store annulla le richieste e il caricamento sul Blob, e ferma l’orologio', async () => {
      started();
      const token = http.expectOne(TOKEN_URL);
      injector?.destroy();
      injector = undefined;

      expect(token.cancelled).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('distruggere lo store durante il Blob lo interrompe e non manda l’inoltro', async () => {
      started();
      await tokenGiven();
      const request = blob.mock.calls[0]?.[0] as BlobUploadRequest;
      injector?.destroy();
      injector = undefined;

      expect(request.signal.aborted).toBe(true);
      failBlob(new Error('annullato'));
      await vi.advanceTimersByTimeAsync(0);
      http.expectNone(FORWARD_URL);
    });
  });
});
