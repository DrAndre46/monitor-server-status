// Invio dei comandi a GIANTS con gli header scritti come li scrive Chrome (D-118).
// `fetch` di Node (undici) manda i nomi degli header in minuscolo (`content-length`, `host`, `user-agent`):
// il webserver di GIANTS li cerca con le maiuscole esatte. Prove, dal log Webserver dell'11/12: con
// `user-agent: node` il log ha lo User-Agent vuoto, con `User-Agent: …` lo mostra; e il `POST` di `fetch`
// otteneva un `303` più corto di 12 byte di quello di Chrome (`&x-status=-2` in meno: nessun campo letto)
// e la partita non si fermava. `node:http` manda i nomi come glieli si danno, quindi qui `Content-Length`,
// `Host` e gli altri partono come nel browser.
// Solo trasporto: indirizzo, metodo e corpo li ha già controllati la lista chiusa di giants-control.ts (P-12).
// Nessun log e nessun errore con dati ricevuti o inviati (P-04).

import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

/** L'ordine con cui Chrome scrive gli header di un `POST` di un form; gli altri vanno in fondo. */
const CHROME_ORDER: readonly string[] = [
  'Host',
  'Connection',
  'Content-Length',
  'Cache-Control',
  'Upgrade-Insecure-Requests',
  'Origin',
  'Content-Type',
  'User-Agent',
  'Accept',
  'Referer',
  'Accept-Encoding',
  'Accept-Language',
  'Cookie',
];

// Stati senza corpo: `Response` rifiuta un corpo con questi
const NO_BODY_STATUSES: ReadonlySet<number> = new Set([101, 204, 205, 304]);

/** `content-type` → `Content-Type`: ogni parte del nome con la maiuscola iniziale, come in un browser. */
export function canonicalHeaderName(name: string): string {
  return name
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join('-');
}

/**
 * Gli header da mandare, con i nomi scritti bene e nell'ordine di Chrome: `Host` dall'indirizzo,
 * `Connection: keep-alive` e `Content-Length` dal corpo, poi quelli passati da chi chiama.
 */
export function chromeHeaders(
  url: URL,
  given: Headers,
  bodyBytes: number | null,
): [string, string][] {
  const byName = new Map<string, string>();
  for (const [name, value] of given) byName.set(canonicalHeaderName(name), value);
  // Host, collegamento e lunghezza non li sceglie chi chiama: li dice l'indirizzo e il corpo
  byName.set('Host', url.host);
  byName.set('Connection', 'keep-alive');
  if (bodyBytes === null) byName.delete('Content-Length');
  else byName.set('Content-Length', String(bodyBytes));
  const first = CHROME_ORDER.filter((name) => byName.has(name));
  const rest = [...byName.keys()].filter((name) => !CHROME_ORDER.includes(name));
  return [...first, ...rest].map((name): [string, string] => [name, byName.get(name) ?? '']);
}

/**
 * Come `fetch` per un `POST` di un form (o una `GET`), ma con gli header in maiuscole e ordine di Chrome.
 * Non segue mai i reindirizzamenti (D-76): la risposta 3xx si restituisce com'è. Il segnale annulla la
 * richiesta e dà un errore, che chi chiama traduce in `TIMEOUT`.
 */
export async function formFetch(
  input: string | URL | Request,
  init: RequestInit = {},
): Promise<Response> {
  const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url);
  const bodyText = bodyToText(init.body);
  const bodyBytes = bodyText === null ? null : Buffer.byteLength(bodyText);
  const headers = Object.fromEntries(chromeHeaders(url, new Headers(init.headers), bodyBytes));
  const transport = url.protocol === 'https:' ? https : http;

  return await new Promise<Response>((resolve, reject) => {
    const request = transport.request(
      url,
      {
        method: init.method ?? 'GET',
        headers,
        // Una connessione nuova per ogni richiesta: nessuna resta aperta tra una chiamata e l'altra
        agent: false,
        ...(init.signal ? { signal: init.signal } : {}),
      },
      (message) => {
        resolve(toResponse(message));
      },
    );
    request.on('error', reject);
    // Intestazioni e corpo partono insieme in un solo invio, come fa il browser
    request.end(bodyText ?? undefined);
  });
}

function bodyToText(body: RequestInit['body']): string | null {
  if (body === undefined || body === null) return null;
  if (typeof body === 'string') return body;
  if (body instanceof URLSearchParams) return body.toString();
  // Gli unici corpi dei comandi sono form: altro non esiste (P-12)
  throw new TypeError('Corpo non supportato');
}

function toResponse(message: http.IncomingMessage): Response {
  const headers = new Headers();
  const raw = message.rawHeaders;
  for (let index = 0; index + 1 < raw.length; index += 2) {
    try {
      headers.append(raw[index] ?? '', raw[index + 1] ?? '');
    } catch {
      // Un header illeggibile si salta: non serve a nessuno dei chiamanti
    }
  }
  const status = message.statusCode ?? 0;
  const body = NO_BODY_STATUSES.has(status)
    ? null
    : (Readable.toWeb(message) as unknown as NodeReadableStream<Uint8Array>);
  if (body === null) message.resume();
  return new Response(body as BodyInit | null, {
    status,
    statusText: message.statusMessage ?? '',
    headers,
  });
}
