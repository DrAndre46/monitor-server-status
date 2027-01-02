// Lettura limitata delle risposte (§6.4, D-53): una sola per feed e interfaccia GIANTS. Nessuna rete.
import { describe, expect, it } from 'vitest';
import { discardBody, readLimited, readPrefix } from '../../server/sources/read-body';

class TooLarge extends Error {}
const tooLarge = (): Error => new TooLarge();

/** Una risposta che arriva a pezzi, e che ricorda quanti ne ha dati e se è stata chiusa prima della fine. */
function chunked(chunks: readonly Uint8Array<ArrayBuffer>[], headers?: HeadersInit) {
  const state = { sent: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array<ArrayBuffer>>(
    {
      pull(controller) {
        const chunk = chunks[state.sent];
        if (chunk === undefined) return controller.close();
        state.sent += 1;
        controller.enqueue(chunk);
      },
      cancel() {
        state.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { response: new Response(body, { headers }), state };
}

const bytes = (...values: number[]): Uint8Array<ArrayBuffer> => new Uint8Array(values);

describe('readLimited', () => {
  it('unisce i pezzi, anche esattamente al limite', async () => {
    const { response } = chunked([bytes(1, 2), bytes(3)]);
    expect([...(await readLimited(response, 3, tooLarge))]).toEqual([1, 2, 3]);
  });

  it('si ferma appena supera il limite, senza leggere il resto', async () => {
    const { response, state } = chunked([bytes(1, 2), bytes(3, 4), bytes(5, 6)]);
    await expect(readLimited(response, 3, tooLarge)).rejects.toBeInstanceOf(TooLarge);
    expect(state).toEqual({ sent: 2, cancelled: true });
  });

  it('con un Content-Length oltre il limite non legge nulla', async () => {
    const { response, state } = chunked([bytes(1)], { 'Content-Length': '4' });
    await expect(readLimited(response, 3, tooLarge)).rejects.toBeInstanceOf(TooLarge);
    expect(state).toEqual({ sent: 0, cancelled: true });
  });

  it('senza corpo dà zero byte', async () => {
    expect(await readLimited(new Response(null), 3, tooLarge)).toHaveLength(0);
  });
});

describe('readPrefix', () => {
  it('legge solo fino al limite e decodifica intero un carattere diviso tra due pezzi', async () => {
    const { response, state } = chunked([bytes(0xc3), bytes(0xa8), bytes(0x21)]);
    expect(await readPrefix(response, 2)).toBe('è');
    expect(state).toEqual({ sent: 2, cancelled: true });
  });

  it('un corpo più corto del limite si legge tutto; senza corpo è vuoto', async () => {
    expect(await readPrefix(new Response('ciao'), 100)).toBe('ciao');
    expect(await readPrefix(new Response(null), 100)).toBe('');
  });
});

describe('discardBody', () => {
  it('chiude un corpo non letto', async () => {
    const { response, state } = chunked([bytes(1)]);
    await discardBody(response);
    expect(state.cancelled).toBe(true);
  });
});
