import { describe, expect, it } from 'vitest';
import {
  LOGIN_MAX_FAILURES,
  LOGIN_WINDOW_MS,
  LoginLimiter,
  clientKey,
} from '../../server/auth/login-limit';

const NOW = Date.UTC(2026, 10, 3, 12, 0, 0);
const IP = '203.0.113.7';

function failTimes(limiter: LoginLimiter, key: string, times: number, at = NOW): void {
  for (let i = 0; i < times; i++) limiter.recordFailure(key, at);
}

describe('LoginLimiter', () => {
  it('permette 4 errori e blocca dal quinto in poi', () => {
    const limiter = new LoginLimiter();
    failTimes(limiter, IP, LOGIN_MAX_FAILURES - 1);
    expect(limiter.check(IP, NOW)).toEqual({ allowed: true });
    limiter.recordFailure(IP, NOW);
    expect(limiter.check(IP, NOW).allowed).toBe(false);
  });

  it('dice quanti secondi aspettare, contando dal fallimento che sblocca', () => {
    const limiter = new LoginLimiter();
    failTimes(limiter, IP, LOGIN_MAX_FAILURES);
    expect(limiter.check(IP, NOW)).toEqual({ allowed: false, retryAfterSec: 900 });
    expect(limiter.check(IP, NOW + 60_000)).toEqual({ allowed: false, retryAfterSec: 840 });
  });

  it('sblocca quando i fallimenti escono dalla finestra di 15 minuti', () => {
    const limiter = new LoginLimiter();
    failTimes(limiter, IP, LOGIN_MAX_FAILURES);
    expect(limiter.check(IP, NOW + LOGIN_WINDOW_MS - 1).allowed).toBe(false);
    expect(limiter.check(IP, NOW + LOGIN_WINDOW_MS)).toEqual({ allowed: true });
  });

  it('conta solo i fallimenti dentro la finestra mobile', () => {
    const limiter = new LoginLimiter();
    failTimes(limiter, IP, 3, NOW);
    failTimes(limiter, IP, 2, NOW + LOGIN_WINDOW_MS - 1000);
    // Al tempo NOW + finestra i primi 3 sono scaduti: restano 2 fallimenti
    expect(limiter.check(IP, NOW + LOGIN_WINDOW_MS)).toEqual({ allowed: true });
  });

  it('tiene separati i client', () => {
    const limiter = new LoginLimiter();
    failTimes(limiter, IP, LOGIN_MAX_FAILURES);
    expect(limiter.check('198.51.100.1', NOW)).toEqual({ allowed: true });
  });

  it('azzera i fallimenti dopo un accesso riuscito', () => {
    const limiter = new LoginLimiter();
    failTimes(limiter, IP, LOGIN_MAX_FAILURES - 1);
    limiter.reset(IP);
    failTimes(limiter, IP, LOGIN_MAX_FAILURES - 1);
    expect(limiter.check(IP, NOW)).toEqual({ allowed: true });
  });

  it('non ricorda più di un numero fisso di client', () => {
    const limiter = new LoginLimiter();
    for (let i = 0; i < 1500; i++) limiter.recordFailure(`client-${i}`, NOW);
    // Il client più vecchio è stato scordato, l'ultimo no
    failTimes(limiter, 'client-0', LOGIN_MAX_FAILURES - 1);
    expect(limiter.check('client-0', NOW)).toEqual({ allowed: true });
    failTimes(limiter, 'client-1499', LOGIN_MAX_FAILURES - 1);
    expect(limiter.check('client-1499', NOW).allowed).toBe(false);
  });
});

describe('clientKey', () => {
  const request = (headers: Record<string, string>): Request =>
    new Request('https://sito.example/api/login', { method: 'POST', headers });

  it('usa il primo indirizzo di x-forwarded-for', () => {
    expect(clientKey(request({ 'x-forwarded-for': ' 203.0.113.7 , 10.0.0.1' }))).toBe(IP);
  });

  it('ripiega su x-real-ip e poi su "unknown"', () => {
    expect(clientKey(request({ 'x-real-ip': '198.51.100.2' }))).toBe('198.51.100.2');
    expect(clientKey(request({}))).toBe('unknown');
  });
});
