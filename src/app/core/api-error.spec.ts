import { HttpErrorResponse } from '@angular/common/http';
import { describe, expect, it } from 'vitest';
import { readApiError, readApiMessage } from './api-error';

const failure = (error: unknown): HttpErrorResponse =>
  new HttpErrorResponse({ status: 502, error });

describe('readApiError', () => {
  it('legge il codice e l’attesa', () => {
    const error = failure({ error: 'COOLDOWN', message: 'Attendi.', retryAfterSec: 25 });
    expect(readApiError(error)).toEqual({ code: 'COOLDOWN', retryAfterSec: 25 });
  });

  it.each([undefined, null, '25', Number.NaN, Infinity])(
    'con un’attesa che non è un numero (%s) la dà null',
    (retryAfterSec) => {
      const error = failure({ error: 'TIMEOUT', retryAfterSec });
      expect(readApiError(error)).toEqual({ code: 'TIMEOUT', retryAfterSec: null });
    },
  );

  it.each([null, 'testo', {}, { error: 5 }, { message: 'senza codice' }])(
    'un corpo di un’altra forma (%j) dà null',
    (body) => {
      expect(readApiError(failure(body))).toBeNull();
    },
  );

  it('un errore che non viene da HTTP dà null', () => {
    expect(readApiError(new Error('COOLDOWN'))).toBeNull();
    expect(readApiMessage(new Error('COOLDOWN'))).toBeNull();
  });
});

describe('readApiMessage', () => {
  it('dà il messaggio dell’API e scarta quelli vuoti o di un’altra forma', () => {
    expect(readApiMessage(failure({ error: 'X', message: 'Riprova.' }))).toBe('Riprova.');
    expect(readApiMessage(failure({ error: 'X', message: '' }))).toBeNull();
    expect(readApiMessage(failure({ error: 'X', message: 5 }))).toBeNull();
    expect(readApiMessage(failure(null))).toBeNull();
  });
});
