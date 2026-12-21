import { InjectionToken } from '@angular/core';
import type { put } from '@vercel/blob/client';

/** Cosa serve a caricare un file sul Blob privato (R-46, D-128): il percorso e il token che ha dato il sito. */
export interface BlobUploadRequest {
  readonly pathname: string;
  readonly file: File;
  /** Il token di `/api/mods/upload-token`: vale per quel solo percorso. */
  readonly clientToken: string;
  readonly signal: AbortSignal;
  /** La percentuale vera da 0 a 100, a ogni pezzo caricato. */
  readonly onProgress: (percent: number) => void;
}

export type BlobUploader = (request: BlobUploadRequest) => Promise<void>;

/** La parte della libreria che serve: `put()` del browser, con il token già in mano. */
export interface BlobClient {
  readonly put: typeof put;
}

/**
 * Carica lo zip sul Blob privato, a pezzi e direttamente a Vercel: la funzione del sito non vede i byte (D-128). La
 * libreria arriva da `load`, che nell'app la scarica solo al primo caricamento (pesa e a molte visite non serve) e
 * nei test è finta. Il token lo chiede lo store al sito con `HttpClient` (e non la libreria con `upload()`): così un
 * 401 riporta al login e un errore del sito arriva con il suo testo, mentre la libreria darebbe sempre lo stesso
 * «Failed to retrieve the client token».
 */
export function createBlobUploader(load: () => Promise<BlobClient>): BlobUploader {
  return async ({ pathname, file, clientToken, signal, onProgress }) => {
    const client = await load();
    await client.put(pathname, file, {
      access: 'private',
      token: clientToken,
      multipart: true,
      contentType: 'application/zip',
      abortSignal: signal,
      onUploadProgress: ({ percentage }) => {
        onProgress(percentage);
      },
    });
  };
}

/** Sostituibile nei test dello store e dei componenti: nessun test carica nulla su Vercel. */
export const BLOB_UPLOADER = new InjectionToken<BlobUploader>('BLOB_UPLOADER', {
  providedIn: 'root',
  factory: () => createBlobUploader(() => import('@vercel/blob/client')),
});
