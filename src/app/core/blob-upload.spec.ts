import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { BLOB_UPLOADER, createBlobUploader, type BlobClient } from './blob-upload';

type Put = BlobClient['put'];

// Un `put` finto che ricorda come lo chiamano; `result` è quello che risponde
function fakeClient(result: Promise<unknown> = Promise.resolve({})): {
  client: BlobClient;
  put: ReturnType<typeof vi.fn>;
} {
  const put = vi.fn(() => result);
  return { client: { put: put as unknown as Put }, put };
}

describe('createBlobUploader', () => {
  const file = new File(['PK'], 'FS25_New.zip', { type: 'application/zip' });

  it('carica sul Blob privato a pezzi, con il token del sito e il solo tipo zip', async () => {
    const { client, put } = fakeClient();
    const signal = new AbortController().signal;
    await createBlobUploader(() => Promise.resolve(client))({
      pathname: 'mod-upload/a/FS25_New.zip',
      file,
      clientToken: 'token-finto',
      signal,
      onProgress: () => undefined,
    });

    expect(put).toHaveBeenCalledOnce();
    expect(put).toHaveBeenCalledWith('mod-upload/a/FS25_New.zip', file, {
      access: 'private',
      token: 'token-finto',
      multipart: true,
      contentType: 'application/zip',
      abortSignal: signal,
      onUploadProgress: expect.any(Function),
    });
  });

  it('passa la percentuale della libreria a chi la mostra', async () => {
    const { client, put } = fakeClient();
    const percents: number[] = [];
    await createBlobUploader(() => Promise.resolve(client))({
      pathname: 'mod-upload/a/FS25_New.zip',
      file,
      clientToken: 'token-finto',
      signal: new AbortController().signal,
      onProgress: (percent) => percents.push(percent),
    });

    const options = (put.mock.calls[0] as unknown[])[2] as {
      onUploadProgress: (event: { loaded: number; total: number; percentage: number }) => void;
    };
    options.onUploadProgress({ loaded: 1, total: 4, percentage: 25 });
    options.onUploadProgress({ loaded: 4, total: 4, percentage: 100 });
    expect(percents).toEqual([25, 100]);
  });

  it('l’errore della libreria arriva a chi chiama, senza essere nascosto', async () => {
    const { client } = fakeClient(Promise.reject(new Error('rete caduta')));

    await expect(
      createBlobUploader(() => Promise.resolve(client))({
        pathname: 'mod-upload/a/FS25_New.zip',
        file,
        clientToken: 'token-finto',
        signal: new AbortController().signal,
        onProgress: () => undefined,
      }),
    ).rejects.toThrow('rete caduta');
  });

  it('se la libreria non si scarica, l’errore arriva a chi chiama', async () => {
    await expect(
      createBlobUploader(() => Promise.reject(new Error('chunk non trovato')))({
        pathname: 'mod-upload/a/FS25_New.zip',
        file,
        clientToken: 'token-finto',
        signal: new AbortController().signal,
        onProgress: () => undefined,
      }),
    ).rejects.toThrow('chunk non trovato');
  });
});

describe('BLOB_UPLOADER', () => {
  it('di norma c’è il caricatore vero, una funzione pronta all’uso', () => {
    expect(typeof TestBed.inject(BLOB_UPLOADER)).toBe('function');
  });
});
