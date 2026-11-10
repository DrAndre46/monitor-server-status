import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import type { LoginRequest, SessionResponse } from '../../../shared/api-types';

const LOGIN_URL = '/api/login';
const LOGOUT_URL = '/api/logout';
const SESSION_URL = '/api/session';

const GENERIC_LOGIN_ERROR = 'Impossibile completare l’accesso. Riprova tra poco.';
const NO_SESSION_ERROR = 'Accesso riuscito, ma la sessione non risulta attiva. Controlla i cookie.';

export type LoginResult = { ok: true } | { ok: false; message: string };

// Le API rispondono sempre con { error, message } e `message` è già in italiano e senza dati
// sensibili (R-05): si mostra così com'è, scartando qualsiasi altra forma di errore.
// Esportata perché la usa anche StatusStore (T-11).
export function readApiMessage(error: unknown): string | null {
  if (!(error instanceof HttpErrorResponse)) return null;
  const body: unknown = error.error;
  if (typeof body !== 'object' || body === null || !('message' in body)) return null;
  return typeof body.message === 'string' && body.message !== '' ? body.message : null;
}

/** Sessione dell'utente: login, logout e verifica con il server (R-01, R-02, R-03). */
@Injectable({ providedIn: 'root' })
export class Auth {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);

  // Il cookie è HttpOnly, quindi il browser non lo può leggere: la sessione si conosce solo
  // chiedendola al server, e qui se ne tiene una copia per non rifare la richiesta a ogni rotta.
  private readonly current = signal<SessionResponse | null>(null);
  readonly session = this.current.asReadonly();

  async login(username: string, password: string): Promise<LoginResult> {
    const body: LoginRequest = { username, password };
    try {
      await firstValueFrom(this.http.post<null>(LOGIN_URL, body));
    } catch (error) {
      return { ok: false, message: readApiMessage(error) ?? GENERIC_LOGIN_ERROR };
    }
    // Il login risponde 204 senza corpo: utente e scadenza si leggono dalla sessione appena creata
    return (await this.checkSession()) ? { ok: true } : { ok: false, message: NO_SESSION_ERROR };
  }

  /** Vero se c'è una sessione valida: usa la copia locale finché non scade, poi chiede al server. */
  async checkSession(): Promise<boolean> {
    const known = this.current();
    if (known !== null && Date.parse(known.expiresAt) > Date.now()) return true;
    try {
      this.current.set(await firstValueFrom(this.http.get<SessionResponse>(SESSION_URL)));
      return true;
    } catch {
      this.current.set(null);
      return false;
    }
  }

  /** Se la richiesta fallisce l'errore sale a chi chiama: il cookie è ancora valido, non si finge di essere usciti. */
  async logout(): Promise<void> {
    await firstValueFrom(this.http.post<null>(LOGOUT_URL, null));
    this.current.set(null);
    await this.router.navigateByUrl('/login');
  }

  /** Chiamato dall'interceptor quando una API risponde 401: la sessione è scaduta o non c'è più. */
  async handleUnauthorized(): Promise<void> {
    this.current.set(null);
    await this.router.navigateByUrl('/login');
  }
}
