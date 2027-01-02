import { HttpErrorResponse } from '@angular/common/http';
import { TimeoutError } from 'rxjs';
import type { ApiError } from '../../../shared/api-types';
import { readApiMessage } from './api-error';

/**
 * Errori di «Gestisci» e di «Carica zip» (R-45, R-46): i testi in italiano e cosa si può dire dopo ogni codice
 * dell'API, cioè se la modifica è partita, se l'attesa di 60 s è iniziata, se l'elenco va riletto (P-09).
 */

const NETWORK_ERROR =
  'Impossibile contattare il sito: controlla la connessione. Non so se la modifica è arrivata: aggiorna l’elenco prima di riprovare.';
const CLIENT_TIMEOUT_ERROR =
  'Il sito non ha risposto in tempo: la modifica potrebbe essere stata eseguita lo stesso. Aggiorna l’elenco prima di riprovare.';
const GENERIC_ERROR = 'Modifica non riuscita: aggiorna l’elenco prima di riprovare.';
// Errori del caricamento di uno zip: non si sa se il file è arrivato a GIANTS, e non lo si afferma (P-09)
const UPLOAD_NETWORK_ERROR =
  'Impossibile contattare il sito: controlla la connessione. Non so se il file è arrivato: aggiorna l’elenco prima di riprovare.';
const UPLOAD_TIMEOUT_ERROR =
  'Il sito non ha risposto in tempo: il file potrebbe essere arrivato lo stesso. Aggiorna l’elenco prima di riprovare.';
const UPLOAD_GENERIC_ERROR = 'Caricamento non riuscito: aggiorna l’elenco prima di riprovare.';
// Il caricamento sul sito (Blob) non è arrivato in fondo: a GIANTS non è partito nulla, e il dialogo lo scrive da sé
export const BLOB_ERROR =
  'Il caricamento sul sito non è riuscito: controlla la connessione e riprova.';
const TOKEN_NETWORK_ERROR = 'Impossibile contattare il sito: controlla la connessione.';
const LIST_NETWORK_ERROR = 'Impossibile contattare il sito: controlla la connessione.';
const LIST_TIMEOUT_ERROR = 'Il sito non ha risposto in tempo mentre leggeva l’elenco delle mod.';
const LIST_GENERIC_ERROR = 'Non sono riuscito a leggere l’elenco delle mod dal server.';

// Errori dopo i quali si sa che nessuna modifica è partita: il server li dà prima di toccare GIANTS, o GIANTS
// ha rifiutato l'accesso. Per gli altri non si afferma nulla
export const NOT_SENT: ReadonlySet<string> = new Set<ApiError['error']>([
  'FORBIDDEN_ORIGIN',
  'COMMANDS_DISABLED',
  'COOLDOWN',
  'STATE_CONFLICT',
  'FEED_UNAVAILABLE',
  'GIANTS_LOGIN_FAILED',
  'INVALID_REQUEST',
  'UPLOAD_NOT_CONFIGURED',
]);

// Il server apre l'attesa di 60 s solo quando arriva a GIANTS: con questi errori non c'è stato alcun accesso, o la
// pagina ha fatto rifiutare l'azione prima dell'invio (STATE_CONFLICT)
export const NO_WAIT: ReadonlySet<string> = new Set<ApiError['error']>([
  'FORBIDDEN_ORIGIN',
  'COMMANDS_DISABLED',
  'STATE_CONFLICT',
  'FEED_UNAVAILABLE',
  'INVALID_REQUEST',
  'UPLOAD_NOT_CONFIGURED',
]);

// Dopo questi errori l'elenco che si ha davanti non è cambiato per colpa dell'azione: non serve rileggerlo
export const NO_RELOAD: ReadonlySet<string> = new Set<ApiError['error']>([
  'FORBIDDEN_ORIGIN',
  'COMMANDS_DISABLED',
  'COOLDOWN',
  'UPLOAD_NOT_CONFIGURED',
]);

export function actionErrorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return CLIENT_TIMEOUT_ERROR;
  if (error instanceof HttpErrorResponse && error.status === 0) return NETWORK_ERROR;
  return readApiMessage(error) ?? GENERIC_ERROR;
}

/** L'errore di `upload-forward`: il sito, la rete o il tempo; mai «nessuna modifica» se non lo dice il server. */
export function uploadErrorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return UPLOAD_TIMEOUT_ERROR;
  if (error instanceof HttpErrorResponse && error.status === 0) return UPLOAD_NETWORK_ERROR;
  return readApiMessage(error) ?? UPLOAD_GENERIC_ERROR;
}

/** L'errore della richiesta del token: nessun file è partito, qualunque sia la causa. */
export function tokenErrorMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse && error.status === 0) return TOKEN_NETWORK_ERROR;
  return readApiMessage(error) ?? BLOB_ERROR;
}

export function listErrorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return LIST_TIMEOUT_ERROR;
  if (error instanceof HttpErrorResponse && error.status === 0) return LIST_NETWORK_ERROR;
  return readApiMessage(error) ?? LIST_GENERIC_ERROR;
}
