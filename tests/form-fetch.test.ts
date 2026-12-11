// Il trasporto dei comandi scrive gli header come Chrome (D-118): nomi con le maiuscole esatte, ordine di Chrome,
// intestazioni e corpo in un solo invio. Il webserver di GIANTS non riconosce `content-length` in minuscolo e
// ignora il corpo del POST (log Webserver dell'11/12). Il server di prova è un socket locale di questo processo
// (127.0.0.1): nessun contatto con GIANTS né con altri computer (P-03).
import net from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canonicalHeaderName, chromeHeaders, formFetch } from '../server/sources/form-fetch';
import { restartServer, stopServer } from '../server/sources/giants-control';
import { login } from '../server/sources/giants-web';

interface Received {
  /** I blocchi di byte come sono arrivati sul socket. */
  chunks: Buffer[];
  text: () => string;
}

let server: net.Server;
let sockets: Set<net.Socket>;
let port = 0;
let received: Received;
let reply: string | null;

beforeEach(async () => {
  received = {
    chunks: [],
    text: () => Buffer.concat(received.chunks).toString('latin1'),
  };
  reply =
    'HTTP/1.1 303 See Other\r\nContent-Length: 5\r\nContent-Type: text/html\r\n' +
    'Location: index.html?lang=en&x-status=-2\r\nSet-Cookie: SessionID=nuovo; path=/\r\n\r\nciao!';
  sockets = new Set();
  server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('data', (chunk: Buffer) => {
      received.chunks.push(chunk);
      // Risponde appena la richiesta è arrivata tutta: intestazioni e, se c'è, il corpo
      const text = received.text();
      const end = text.indexOf('\r\n\r\n');
      const length = /^Content-Length: (\d+)$/im.exec(text)?.[1];
      if (end >= 0 && text.length >= end + 4 + Number(length ?? 0) && reply !== null) {
        socket.write(reply);
      }
    });
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as net.AddressInfo).port;
});

afterEach(async () => {
  for (const socket of sockets) socket.destroy();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const urlOf = (path: string): URL => new URL(path, `http://127.0.0.1:${String(port)}`);

function formHeaders(url: URL): Headers {
  const headers = new Headers();
  headers.set('Content-Type', 'application/x-www-form-urlencoded');
  headers.set('Origin', url.origin);
  headers.set('Referer', url.href);
  headers.set('User-Agent', 'Mozilla/5.0 (compatible; FS25-Monitor)');
  headers.set('Accept-Language', 'en');
  headers.set('Cookie', 'SessionID=abc');
  return headers;
}

describe('canonicalHeaderName', () => {
  it.each([
    ['content-length', 'Content-Length'],
    ['user-agent', 'User-Agent'],
    ['cookie', 'Cookie'],
    ['upgrade-insecure-requests', 'Upgrade-Insecure-Requests'],
    ['ACCEPT-LANGUAGE', 'Accept-Language'],
    ['Host', 'Host'],
  ])('%s → %s', (name, expected) => {
    expect(canonicalHeaderName(name)).toBe(expected);
  });
});

describe('chromeHeaders', () => {
  it('mette Host, Connection e Content-Length per primi e poi gli altri nell’ordine di Chrome', () => {
    const url = new URL('http://giants.invalid:8080/index.html?lang=en');
    const headers = formHeaders(url);
    headers.set('X-Altro', 'si');
    expect(chromeHeaders(url, headers, 16).map(([name]) => name)).toEqual([
      'Host',
      'Connection',
      'Content-Length',
      'Origin',
      'Content-Type',
      'User-Agent',
      'Referer',
      'Accept-Language',
      'Cookie',
      'X-Altro',
    ]);
  });

  it('Host, Connection e Content-Length li decidono l’indirizzo e il corpo, non chi chiama', () => {
    const url = new URL('http://giants.invalid:8080/index.html');
    const headers = new Headers({
      Host: 'altro.invalid',
      'Content-Length': '999',
      Connection: 'close',
    });
    expect(Object.fromEntries(chromeHeaders(url, headers, 16))).toMatchObject({
      Host: 'giants.invalid:8080',
      Connection: 'keep-alive',
      'Content-Length': '16',
    });
  });

  it('senza corpo non c’è Content-Length', () => {
    const url = new URL('http://giants.invalid:8080/index.html');
    const names = chromeHeaders(url, new Headers({ 'Content-Length': '5' }), null).map(([n]) => n);
    expect(names).not.toContain('Content-Length');
  });
});

describe('formFetch', () => {
  it('scrive il POST come Chrome: nomi con le maiuscole esatte, nessuno minuscolo, tutto in un invio', async () => {
    const url = urlOf('/index.html?lang=en');
    await formFetch(url, {
      method: 'POST',
      headers: formHeaders(url),
      body: new URLSearchParams({ stop_server: 'Stop' }),
      redirect: 'manual',
    });

    const text = received.text();
    const [head = '', body = ''] = text.split('\r\n\r\n');
    const lines = head.split('\r\n');
    expect(lines[0]).toBe('POST /index.html?lang=en HTTP/1.1');
    // Tutti i nomi iniziano con la maiuscola: `content-length` minuscolo è ciò che GIANTS non legge
    for (const line of lines.slice(1)) expect(line).toMatch(/^[A-Z][A-Za-z-]*: /);
    expect(lines.slice(1).map((line) => line.split(':')[0])).toEqual([
      'Host',
      'Connection',
      'Content-Length',
      'Origin',
      'Content-Type',
      'User-Agent',
      'Referer',
      'Accept-Language',
      'Cookie',
    ]);
    expect(lines).toContain('Content-Length: 16');
    expect(lines).toContain('Content-Type: application/x-www-form-urlencoded');
    expect(lines).toContain(`Host: 127.0.0.1:${String(port)}`);
    expect(lines).toContain('Cookie: SessionID=abc');
    expect(body).toBe('stop_server=Stop');
    // Intestazioni e corpo arrivano insieme, non in due invii
    expect(received.chunks).toHaveLength(1);
  });

  it('restituisce il 303 com’è, con Location, cookie e corpo, senza seguirlo', async () => {
    const url = urlOf('/index.html?lang=en');
    const response = await formFetch(url, {
      method: 'POST',
      headers: formHeaders(url),
      body: new URLSearchParams({ stop_server: 'Stop' }),
      redirect: 'manual',
    });
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe('index.html?lang=en&x-status=-2');
    expect(response.headers.getSetCookie()).toEqual(['SessionID=nuovo; path=/']);
    await expect(response.text()).resolves.toBe('ciao!');
    // Nessun'altra richiesta: il rimando non si segue
    expect(received.text().match(/HTTP\/1\.1/g)).toHaveLength(1);
  });

  it('una GET non ha Content-Length', async () => {
    reply = 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok';
    const url = urlOf('/index.html?lang=en');
    const response = await formFetch(url, { headers: formHeaders(url) });
    expect(response.status).toBe(200);
    expect(received.text()).not.toMatch(/Content-Length/i);
    expect(received.text().startsWith('GET /index.html?lang=en HTTP/1.1')).toBe(true);
  });

  it('una risposta senza corpo (204) non dà errore', async () => {
    reply = 'HTTP/1.1 204 No Content\r\n\r\n';
    const url = urlOf('/index.html?lang=en');
    const response = await formFetch(url, {
      method: 'POST',
      headers: formHeaders(url),
      body: 'a=b',
    });
    expect(response.status).toBe(204);
    expect(response.body).toBeNull();
  });

  it('il segnale annulla la richiesta con un errore', async () => {
    reply = null; // il server non risponde mai
    const url = urlOf('/index.html?lang=en');
    const controller = new AbortController();
    const pending = formFetch(url, {
      method: 'POST',
      headers: formHeaders(url),
      body: new URLSearchParams({ stop_server: 'Stop' }),
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 30);
    await expect(pending).rejects.toBeInstanceOf(Error);
  });

  it('un errore di rete (nessuno in ascolto) rifiuta la promessa', async () => {
    const probe = net.createServer();
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
    const closedPort = (probe.address() as net.AddressInfo).port;
    await new Promise<void>((resolve) => probe.close(() => resolve()));
    const url = new URL(`http://127.0.0.1:${String(closedPort)}/index.html`);
    await expect(formFetch(url, { headers: new Headers() })).rejects.toBeInstanceOf(Error);
  });

  it('rifiuta un corpo che non è un form', async () => {
    const url = urlOf('/index.html');
    await expect(
      formFetch(url, { method: 'POST', body: new Uint8Array([1, 2]) }),
    ).rejects.toBeInstanceOf(TypeError);
  });
});

describe('comandi senza fetch finto (il collegamento vero)', () => {
  // Il login è finto (risponde col cookie), il comando no: parte con `formFetch` verso il socket di prova
  async function sessionFor(base: string): ReturnType<typeof login> {
    const config = { giantsBaseUrl: base, giantsWebUser: 'u', giantsWebPassword: 'p' };
    return login(config, {
      fetch: () =>
        Promise.resolve(new Response(null, { headers: { 'Set-Cookie': 'SessionID=abc; path=/' } })),
    });
  }

  it.each([
    ['stopServer', stopServer, 'stop_server=Stop'],
    ['restartServer', restartServer, 'restart_server=Restart'],
  ] as const)(
    '%s manda il POST con Content-Length e gli altri nomi scritti bene',
    async (_name, command, body) => {
      const base = `http://127.0.0.1:${String(port)}`;
      const receipt = await command({ giantsBaseUrl: base }, await sessionFor(base));

      const [head = '', sentBody = ''] = received.text().split('\r\n\r\n');
      expect(head.split('\r\n')[0]).toBe('POST /index.html?lang=en HTTP/1.1');
      expect(head).toContain(`\r\nContent-Length: ${String(body.length)}\r\n`);
      expect(head).toContain('\r\nCookie: SessionID=abc');
      expect(head).toContain('\r\nUser-Agent: Mozilla/5.0 (compatible; FS25-Monitor)');
      expect(head).not.toMatch(/\r\n[a-z]/);
      expect(sentBody).toBe(body);
      expect(receipt).toEqual({ status: 303, redirectPath: '/index.html', xStatus: '-2' });
    },
  );
});
