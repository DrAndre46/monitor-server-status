import { HttpErrorResponse } from '@angular/common/http';

/** Codice e attesa di un errore dell'API. */
export interface ApiFailure {
  readonly code: string;
  /** Secondi da aspettare prima di riprovare; null se l'API non li dà. */
  readonly retryAfterSec: number | null;
}

/** Codice e attesa dell'errore dell'API (`{ error, message, retryAfterSec }`), se la risposta ha quella forma. */
export function readApiError(error: unknown): ApiFailure | null {
  if (!(error instanceof HttpErrorResponse)) return null;
  const body: unknown = error.error;
  if (typeof body !== 'object' || body === null || !('error' in body)) return null;
  if (typeof body.error !== 'string') return null;
  const retryAfterSec = 'retryAfterSec' in body ? body.retryAfterSec : null;
  return {
    code: body.error,
    retryAfterSec:
      typeof retryAfterSec === 'number' && Number.isFinite(retryAfterSec) ? retryAfterSec : null,
  };
}

/**
 * Il messaggio dell'errore dell'API. Le API rispondono sempre con { error, message } e `message` è già in italiano
 * e senza dati sensibili (R-05): si mostra così com'è, scartando qualsiasi altra forma di errore.
 */
export function readApiMessage(error: unknown): string | null {
  if (!(error instanceof HttpErrorResponse)) return null;
  const body: unknown = error.error;
  if (typeof body !== 'object' || body === null || !('message' in body)) return null;
  return typeof body.message === 'string' && body.message !== '' ? body.message : null;
}
