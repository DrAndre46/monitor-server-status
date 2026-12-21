// Invio dei comandi a GIANTS con gli header scritti come li scrive Chrome (D-118).
// `fetch` di Node (undici) manda i nomi degli header in minuscolo (`content-length`, `host`, `user-agent`):
// il webserver di GIANTS li cerca con le maiuscole esatte. Prove, dal log Webserver dell'11/12: con
// `user-agent: node` il log ha lo User-Agent vuoto, con `User-Agent: …` lo mostra; e il `POST` di `fetch`
// otteneva un `303` più corto di 12 byte di quello di Chrome (`&x-status=-2` in meno: nessun campo letto)
// e la partita non si fermava. `node:http` manda i nomi come glieli si danno, quindi qui `Content-Length`,
// `Host` e gli altri partono come nel browser.
// `formUpload` fa lo stesso per l'upload di una mod (T-53, D-128): un form `multipart/form-data` con il file a
// flusso, scritto come lo scrive Chrome, con il `Content-Length` calcolato prima di mandare il primo byte.
// Solo trasporto: indirizzo, metodo e corpo li ha già controllati la lista chiusa di giants-control.ts (P-12).
// Nessun log e nessun errore con dati ricevuti o inviati (P-04).

import { randomBytes } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { pipeline, Readable } from 'node:stream';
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

/** Il file di un upload: un campo `file` con il contenuto a flusso e il peso già noto. */
export interface UploadFile {
  /** Nome del campo del form (per GIANTS `file`). */
  readonly field: string;
  readonly fileName: string;
  readonly contentType: string;
  /** Byte del contenuto: servono al `Content-Length`, e il flusso deve darne esattamente quelli. */
  readonly size: number;
  readonly content: AsyncIterable<Uint8Array>;
}

export interface UploadInit {
  /** Gli header di un POST di form (cookie, origine…); `Content-Type` lo scrive `formUpload`. */
  readonly headers?: Headers;
  readonly file: UploadFile;
  /** I campi di testo dopo il file, nell'ordine del form (per GIANTS solo il pulsante `file_upload=Upload`). */
  readonly fields: readonly (readonly [name: string, value: string])[];
  readonly signal?: AbortSignal;
}

// Chrome: «----WebKitFormBoundary» e 16 caratteri casuali
const BOUNDARY_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
// Questi caratteri chiuderebbero o spezzerebbero l'intestazione di una parte: i nomi che li hanno non partono
const UNSAFE_PART_TEXT = /["\r\n]/;

function newBoundary(): string {
  let suffix = '';
  for (const byte of randomBytes(16))
    suffix += BOUNDARY_ALPHABET.charAt(byte % BOUNDARY_ALPHABET.length);
  return `----WebKitFormBoundary${suffix}`;
}

/** Intestazione della parte del file e coda con i campi di testo e la chiusura, come le scrive Chrome. */
function multipartFrame(
  file: UploadFile,
  fields: UploadInit['fields'],
  boundary: string,
): { head: Buffer; tail: Buffer } {
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${file.field}"; filename="${file.fileName}"\r\n` +
      `Content-Type: ${file.contentType}\r\n\r\n`,
  );
  const texts = fields.map(
    ([name, value]) =>
      `\r\n--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}`,
  );
  return { head, tail: Buffer.from(`${texts.join('')}\r\n--${boundary}--\r\n`) };
}

/** Il corpo a pezzi: intestazione, file (contando i byte) e coda; se i byte non sono quelli dichiarati, errore. */
async function* multipartBody(file: UploadFile, frame: { head: Buffer; tail: Buffer }) {
  yield frame.head;
  let sent = 0;
  for await (const chunk of file.content) {
    sent += chunk.byteLength;
    if (sent > file.size) throw new RangeError('Il file ha più byte del dichiarato');
    yield Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  if (sent !== file.size) throw new RangeError('Il file ha meno byte del dichiarato');
  yield frame.tail;
}

/**
 * Manda un `POST` `multipart/form-data` con un file e qualche campo di testo, come lo manda Chrome (stessa
 * forma delle parti, stessi nomi degli header, stesso ordine). Il file passa a flusso: in memoria c'è un
 * pezzo alla volta e la scrittura rallenta se GIANTS legge piano. Il corpo ha la lunghezza di
 * `size` più le intestazioni delle parti, quindi `Content-Length` è noto subito. Se il flusso dà più o
 * meno byte di `size` la richiesta si interrompe con un errore. Non segue i reindirizzamenti (D-76);
 * il segnale annulla la richiesta.
 */
export async function formUpload(url: URL, init: UploadInit): Promise<Response> {
  const { file, fields } = init;
  const texts = [file.field, file.fileName, file.contentType, ...fields.flat()];
  if (texts.some((text) => UNSAFE_PART_TEXT.test(text))) throw new TypeError('Testo non ammesso');
  if (!Number.isSafeInteger(file.size) || file.size < 0) throw new RangeError('Peso non valido');

  const boundary = newBoundary();
  const frame = multipartFrame(file, fields, boundary);
  const given = new Headers(init.headers);
  given.set('Content-Type', `multipart/form-data; boundary=${boundary}`);
  const total = frame.head.byteLength + file.size + frame.tail.byteLength;
  const headers = Object.fromEntries(chromeHeaders(url, given, total));
  const transport = url.protocol === 'https:' ? https : http;

  return await new Promise<Response>((resolve, reject) => {
    const request = transport.request(
      url,
      {
        method: 'POST',
        headers,
        agent: false,
        ...(init.signal ? { signal: init.signal } : {}),
      },
      (message) => {
        resolve(toResponse(message));
      },
    );
    request.on('error', reject);
    // `pipeline` chiude la richiesta a fine file, la interrompe se il flusso sbaglia e ferma il flusso se la
    // richiesta si chiude prima (GIANTS che risponde presto, un errore di rete)
    pipeline(Readable.from(multipartBody(file, frame), { objectMode: false }), request, (error) => {
      if (error) reject(error);
    });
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
