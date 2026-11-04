import { EventEmitter } from 'node:events';
import { inspect } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PING_TIMEOUT_MS,
  PingError,
  pingGame,
  type PingErrorReason,
  type PingSocket,
} from '../../server/sources/ping';

// Valori finti: nessun dato reale, nessuna rete (P-03, P-04). Il socket è sempre finto.
// IP di documentazione (RFC 5737).
const CONFIG = { gameHost: '203.0.113.7', gamePort: 10823 };
const SECRETS = ['203.0.113.7', '10823', 'game.example.test'];

/** Socket finto: gli eventi li emette il test, `destroy` si limita a ricordare la chiamata. */
class FakeSocket extends EventEmitter implements PingSocket {
  readonly destroy = vi.fn();
}

function fakeConnect(socket = new FakeSocket()) {
  // Il tipo dice a `vi.fn` che riceve le opzioni, così il test può controllarle
  const connect = vi.fn<(options: { host: string; port: number }) => PingSocket>(() => socket);
  return { connect, socket };
}

/** Orologio finto: ogni chiamata restituisce il valore successivo della lista. */
function clock(...times: number[]) {
  let index = 0;
  return vi.fn(() => times[Math.min(index++, times.length - 1)] ?? 0);
}

/** Errore come quelli di `node:net`: il messaggio riporta host e porta. */
function netError(code: string): Error {
  return Object.assign(new Error(`connect ${code} 203.0.113.7:10823 game.example.test`), { code });
}

async function pingError(promise: Promise<unknown>): Promise<PingError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof PingError) return error;
    throw error;
  }
  throw new Error('pingGame doveva lanciare PingError');
}

async function expectPingError(
  promise: Promise<unknown>,
  reason: PingErrorReason,
): Promise<PingError> {
  const error = await pingError(promise);
  expect(error.reason).toBe(reason);
  // Nessun indirizzo in nessuna forma dell'errore: messaggio, stack, proprietà e `cause` (P-04)
  const forms = [error.message, error.stack ?? '', inspect(error, { depth: 5 })];
  for (const form of forms) for (const secret of SECRETS) expect(form).not.toContain(secret);
  expect(error.cause).toBeUndefined();
  return error;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('pingGame: connessione riuscita', () => {
  it('si collega a host e porta di gioco, misura il tempo e chiude subito', async () => {
    const { connect, socket } = fakeConnect();
    const promise = pingGame(CONFIG, { connect, now: clock(500, 523) });
    expect(connect).toHaveBeenCalledWith({ host: '203.0.113.7', port: 10823 });
    expect(socket.destroy).not.toHaveBeenCalled();

    socket.emit('connect');
    expect(await promise).toEqual({ ms: 23 });
    expect(socket.destroy).toHaveBeenCalledOnce(); // nessun dato scambiato, connessione chiusa
  });

  it('esclude il tempo della risoluzione del nome (D-53)', async () => {
    const { connect, socket } = fakeConnect();
    const now = clock(0, 300, 318); // inizio, nome risolto dopo 300 ms, connessione dopo altri 18
    const promise = pingGame({ ...CONFIG, gameHost: 'game.example.test' }, { connect, now });
    socket.emit('lookup', null, '203.0.113.7', 4, 'game.example.test');
    socket.emit('connect');
    expect((await promise).ms).toBe(18);
  });

  it('non arrotonda: il formato lo decide chi mostra il dato', async () => {
    const { connect, socket } = fakeConnect();
    const promise = pingGame(CONFIG, { connect, now: clock(10, 12.75) });
    socket.emit('connect');
    expect((await promise).ms).toBe(2.75);
  });

  it('ferma il timer, così non resta niente in sospeso', async () => {
    vi.useFakeTimers();
    const { connect, socket } = fakeConnect();
    const promise = pingGame(CONFIG, { connect });
    socket.emit('connect');
    await promise;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignora un errore che arriva dopo la connessione, senza farlo cadere', async () => {
    const { connect, socket } = fakeConnect();
    const promise = pingGame(CONFIG, { connect, now: clock(0, 5) });
    socket.emit('connect');
    // Senza un ascoltatore di `error`, EventEmitter lancerebbe l'errore qui
    expect(() => socket.emit('error', netError('ECONNRESET'))).not.toThrow();
    expect(await promise).toEqual({ ms: 5 });
    expect(socket.destroy).toHaveBeenCalledOnce();
  });
});

describe('pingGame: timeout di 2 s', () => {
  it('vale 2 s', () => {
    expect(PING_TIMEOUT_MS).toBe(2000);
  });

  it('rinuncia allo scadere dei 2 s, non prima, e chiude il socket', async () => {
    vi.useFakeTimers();
    const { connect, socket } = fakeConnect();
    let settled = false;
    const promise = pingGame(CONFIG, { connect }).finally(() => (settled = true));
    const result = expectPingError(promise, 'TIMEOUT');

    await vi.advanceTimersByTimeAsync(PING_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await result;
    expect(socket.destroy).toHaveBeenCalledOnce();
  });

  it('ignora una connessione che arriva dopo il timeout', async () => {
    vi.useFakeTimers();
    const { connect, socket } = fakeConnect();
    const result = expectPingError(pingGame(CONFIG, { connect }), 'TIMEOUT');
    await vi.advanceTimersByTimeAsync(PING_TIMEOUT_MS);
    socket.emit('connect');
    await result;
    expect(socket.destroy).toHaveBeenCalledOnce();
  });

  it('accetta un timeout diverso, per i test di chi lo usa', async () => {
    vi.useFakeTimers();
    const { connect } = fakeConnect();
    const result = expectPingError(pingGame(CONFIG, { connect, timeoutMs: 50 }), 'TIMEOUT');
    await vi.advanceTimersByTimeAsync(50);
    await result;
  });
});

describe('pingGame: errori tipizzati senza indirizzo', () => {
  it('riconosce la porta che rifiuta le connessioni TCP (V-7)', async () => {
    const { connect, socket } = fakeConnect();
    const promise = pingGame(CONFIG, { connect });
    socket.emit('error', netError('ECONNREFUSED'));
    const error = await expectPingError(promise, 'REFUSED');
    expect(error.code).toBeNull();
    expect(socket.destroy).toHaveBeenCalledOnce();
  });

  it.each(['EHOSTUNREACH', 'ENOTFOUND', 'ECONNRESET', 'ETIMEDOUT'])(
    'trasforma %s in NETWORK con il solo codice',
    async (code) => {
      const { connect, socket } = fakeConnect();
      const promise = pingGame(CONFIG, { connect });
      socket.emit('error', netError(code));
      const error = await expectPingError(promise, 'NETWORK');
      expect(error.code).toBe(code);
      expect(error.message).toBe(`Ping non riuscito: errore di rete (${code})`);
    },
  );

  it('resta in piedi se arriva un secondo errore dopo il primo', async () => {
    const { connect, socket } = fakeConnect();
    const promise = pingGame(CONFIG, { connect });
    socket.emit('error', netError('ECONNRESET'));
    expect(() => socket.emit('error', netError('EPIPE'))).not.toThrow();
    expect((await expectPingError(promise, 'NETWORK')).code).toBe('ECONNRESET');
  });

  it('scarta un codice che non ha la forma di un codice di Node', async () => {
    const { connect, socket } = fakeConnect();
    const promise = pingGame(CONFIG, { connect });
    socket.emit('error', netError('203.0.113.7:10823'));
    expect((await expectPingError(promise, 'NETWORK')).code).toBeNull();
  });

  it('trasforma un errore lanciato subito dalla connessione in NETWORK', async () => {
    vi.useFakeTimers();
    const connect = vi.fn((): PingSocket => {
      throw new RangeError('Port should be >= 0 and < 65536. Received 203.0.113.7:10823');
    });
    await expectPingError(pingGame(CONFIG, { connect }), 'NETWORK');
    expect(vi.getTimerCount()).toBe(0);
  });
});
