// Zip dal sito (T-53; R-46, P-12; D-110, D-117, D-118, D-128; 02-design.md §3.2, §6.5). Le rotte
// `/api/mods/upload-token` e `/api/mods/upload-forward` passano da `handleModsRoute` (`mod-handler.ts`), nell'unica
// funzione `api/mods/[action].ts`.
// Il browser carica lo zip sul Blob privato (a pezzi, direttamente a Vercel: la funzione non vede i byte e non ha
// il limite di 4,5 MB) con un token che emette `upload-token`. Poi `upload-forward` lo legge dal Blob a flusso e lo
// inoltra a GIANTS (`uploadMod`), perché GIANTS accetta lo zip solo come upload multipart: nessun indirizzo da
// cui scaricarlo. Il Blob si cancella sempre a fine inoltro, anche con un errore (`ttlDays` 1 è la rete di
// sicurezza se la funzione muore prima).
// Inoltro: protezioni (`guards.ts`) → percorso del Blob → attesa di 60 s delle mod → stato dal feed (solo a
// partita ferma) → peso del Blob → login e pagina Mod, che deve confermare partita ferma e nome assente → primi
// byte del file (`PK\x03\x04`) → invio entro 260 s dall'inizio → rilettura della pagina Mod finché il file
// compare (D-117: il `303` di GIANTS arriva a qualunque `POST`, eseguito o no).
// Il token del Blob e i nomi dei file non escono mai nei log né negli errori (P-04): il log scrive solo numeri.
import { BlobNotFoundError, del, get, head } from '@vercel/blob';
import { handleUpload, type HandleUploadBody } from '@vercel/blob/client';
import type { ModsPage } from '../core/giants/parse-mods-page';
import type { ModsActionResponse } from '../shared/api-types';
import {
  MOD_UPLOAD_BUDGET_SEC,
  MOD_UPLOAD_MAX_BYTES,
  isModActionAllowed,
  modActionRefusal,
  modUploadFileName,
} from '../shared/commands';
import { MOD_COOLDOWN, cooldownCookie } from './auth/cooldown';
import { readState } from './command-handler';
import { loadConfig, type Config } from './config';
import { guardCommand, guardCooldown } from './guards';
import { errorResponse, internalErrorResponse, jsonResponse, redact } from './http';
import { giantsErrorResponse, isGiantsError, readPage, type Stage } from './mod-common';
import { uploadMod, type CommandReceipt } from './sources/giants-control';
import { GIANTS_MODS_TIMEOUT_MS, login, modsPage, type GiantsSession } from './sources/giants-web';

/** Il corpo di una richiesta è piccolo (un evento del Blob o un percorso): sopra questa lunghezza non è valido. */
const MAX_BODY_CHARS = 2048;
/** Il token per caricare vale due ore: abbastanza per uno zip da 1 GB anche su una linea lenta. */
const TOKEN_VALID_MS = 2 * 60 * 60 * 1000;
/** Il Blob sparisce da solo dopo un giorno, anche se la funzione muore prima di cancellarlo (D-128). */
const BLOB_TTL_DAYS = 1;

/**
 * Tempo massimo di tutto l'inoltro fino alla fine dell'invio, dall'inizio della richiesta: 260 s su 300 di una
 * funzione Vercel Hobby (`maxDuration` in `vercel.json`); gli altri 40 s servono a rileggere la pagina Mod e a
 * cancellare il Blob (D-128).
 */
export const UPLOAD_BUDGET_MS = MOD_UPLOAD_BUDGET_SEC * 1000;
/** Con meno tempo di questo l'invio non parte: un file lasciato a metà su GIANTS è peggio di un rifiuto. */
const MIN_SEND_MS = 60_000;
/** Dopo l'invio si rilegge la pagina Mod: subito e dopo queste attese (in ms), finché il file compare. */
const VERIFY_WAITS_MS: readonly number[] = [0, 3000, 5000, 10_000];
/**
 * La verifica finisce entro 290 s dall'inizio della richiesta, qualunque sia la lentezza di GIANTS: a 300 s Vercel
 * chiude la funzione, e senza questo limite non partirebbero né la risposta né la cancellazione del Blob.
 */
const VERIFY_DEADLINE_MS = 290_000;
/** Con meno tempo di questo una lettura della pagina Mod (circa 5 MB) non comincia nemmeno. */
const MIN_READ_MS = 2000;
/** La libreria del Blob riprova da sola anche a lungo: la cancellazione non deve superare i 300 s della funzione. */
const DELETE_TIMEOUT_MS = 8000;

const ZIP_START = [0x50, 0x4b, 0x03, 0x04] as const;

// --- Token ------------------------------------------------------------------------------------

/** Un percorso o un evento che il sito non ammette: diventa `400 INVALID_REQUEST`. */
class InvalidUpload extends Error {}

/**
 * `POST /api/mods/upload-token`: il token con cui il browser carica lo zip sul Blob. Sessione, `Origin` e
 * Production come i comandi, ma senza l'attesa di 60 s e senza contattare GIANTS. Solo l'evento
 * `blob.generate-client-token`, solo per un percorso `mod-upload/<uuid>/<nome>.zip`.
 */
export async function handleUploadToken(request: Request): Promise<Response> {
  let config: Config | undefined;
  try {
    config = loadConfig();
    const guard = guardCommand(request, config, process.env, Date.now(), null);
    if (!guard.ok) return guard.response;
    if (config.blobReadWriteToken === undefined) return errorResponse('UPLOAD_NOT_CONFIGURED');
    const event = await readTokenEvent(request);
    if (event === null) return errorResponse('INVALID_REQUEST');
    const token = await handleUpload({
      request,
      body: event,
      token: config.blobReadWriteToken,
      onBeforeGenerateToken: (pathname) => {
        if (modUploadFileName(pathname) === null) throw new InvalidUpload();
        return Promise.resolve({
          allowedContentTypes: ['application/zip'],
          maximumSizeInBytes: MOD_UPLOAD_MAX_BYTES,
          allowOverwrite: false,
          addRandomSuffix: false,
          ttlDays: BLOB_TTL_DAYS,
          validUntil: Date.now() + TOKEN_VALID_MS,
        });
      },
      // Nessun `onUploadCompleted`: Vercel non richiama il sito, che alla richiamata non avrebbe la sessione
    });
    return jsonResponse(token);
  } catch (error) {
    if (error instanceof InvalidUpload) return errorResponse('INVALID_REQUEST');
    return internalErrorResponse(error, config);
  }
}

/** L'evento del Blob che chiede un token, solo se ha la forma attesa; ogni altro evento è `null`. */
async function readTokenEvent(request: Request): Promise<HandleUploadBody | null> {
  const body = await readJsonObject(request);
  if (body === null || body['type'] !== 'blob.generate-client-token') return null;
  const payload = body['payload'];
  if (typeof payload !== 'object' || payload === null) return null;
  const { pathname, multipart } = payload as Record<string, unknown>;
  if (typeof pathname !== 'string' || typeof multipart !== 'boolean') return null;
  // `clientPayload` non serve e non si inoltra: il percorso dice tutto
  return {
    type: 'blob.generate-client-token',
    payload: { pathname, multipart, clientPayload: null },
  };
}

/** Il corpo come oggetto JSON piccolo; `null` se è illeggibile, troppo lungo o non è un oggetto. */
async function readJsonObject(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_CHARS) return null;
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

// --- Inoltro ----------------------------------------------------------------------------------

/** Una risposta e se l'attesa di 60 s deve partire: sì dopo ogni contatto con GIANTS, no se nulla è cambiato. */
interface Outcome {
  readonly response: Response;
  readonly cooldown: boolean;
}

const refused = (response: Response): Outcome => ({ response, cooldown: false });

/**
 * `POST /api/mods/upload-forward` con corpo `{ pathname }`: inoltra a GIANTS lo zip già caricato sul Blob e
 * risponde con l'elenco riletto. Da quando si conosce il percorso, il Blob si cancella a qualunque esito, anche con
 * l'attesa di 60 s ancora aperta. Chi non supera sessione, `Origin` e Production non fa cancellare nulla.
 */
export async function handleUploadForward(request: Request): Promise<Response> {
  const startedAt = Date.now();
  let config: Config | undefined;
  let upload: Upload | null = null;
  try {
    config = loadConfig();
    const guard = guardCommand(request, config, process.env, startedAt, null);
    if (!guard.ok) return guard.response;
    if (config.blobReadWriteToken === undefined) return errorResponse('UPLOAD_NOT_CONFIGURED');
    upload = parseUpload(await readJsonObject(request));
    if (upload === null) return errorResponse('INVALID_REQUEST');
    const wait = guardCooldown(request, config, startedAt, MOD_COOLDOWN);
    if (!wait.ok) return wait.response;
    const { response, cooldown } = await forward(upload, config, startedAt);
    if (cooldown) {
      response.headers.append(
        'Set-Cookie',
        cooldownCookie(config.sessionSecret, Date.now(), MOD_COOLDOWN),
      );
    }
    return response;
  } catch (error) {
    return internalErrorResponse(error, config);
  } finally {
    if (upload !== null && config !== undefined) await removeBlob(upload.pathname, config);
  }
}

interface Upload {
  readonly pathname: string;
  readonly fileName: string;
}

/** Il corpo `{ pathname }`: solo quel campo, con un percorso di `modUploadPathname`; altrimenti `null`. */
function parseUpload(body: Record<string, unknown> | null): Upload | null {
  if (body === null || Object.keys(body).length !== 1) return null;
  const pathname = body['pathname'];
  const fileName = modUploadFileName(pathname);
  return typeof pathname === 'string' && fileName !== null ? { pathname, fileName } : null;
}

/** Stato dal feed, peso del Blob, poi GIANTS: ogni controllo che rifiuta lo fa prima di toccare il server. */
async function forward(upload: Upload, config: Config, startedAt: number): Promise<Outcome> {
  const state = await readState(config);
  if (state instanceof Response) return refused(state);
  if (!isModActionAllowed(state)) {
    return refused(errorResponse('STATE_CONFLICT', { message: modActionRefusal(state) }));
  }
  const size = await blobSize(upload.pathname, config);
  if (size instanceof Response) return refused(size);
  return sendToGiants(upload, size, config, startedAt);
}

/** Il peso del Blob, o la risposta se manca, è vuoto o supera il limite (`MOD_UPLOAD_MAX_BYTES`). */
async function blobSize(pathname: string, config: Config): Promise<number | Response> {
  try {
    const { size } = await head(pathname, { token: config.blobReadWriteToken });
    if (size < 1 || size > MOD_UPLOAD_MAX_BYTES) {
      return errorResponse('INVALID_REQUEST', {
        message: 'Il file è vuoto o supera il limite di peso. Nessun file inviato.',
      });
    }
    return size;
  } catch (error) {
    return blobFailure(error, config);
  }
}

/**
 * Login, pagina Mod, controlli, invio e verifica, in questo ordine. Non rifiuta mai: ogni errore diventa una
 * risposta. `stage` dice se il file è già partito: prima un errore vuol dire che non è cambiato nulla (P-09).
 */
async function sendToGiants(
  upload: Upload,
  size: number,
  config: Config,
  startedAt: number,
): Promise<Outcome> {
  const progress: Progress = { stage: 'before', source: null };
  try {
    return await checkAndSend(upload, size, config, startedAt, progress);
  } catch (error) {
    const response = isGiantsError(error)
      ? giantsErrorResponse(error, config, progress.stage)
      : internalErrorResponse(error, config);
    return { response, cooldown: true };
  } finally {
    await progress.source?.close();
  }
}

/** Dove è arrivato l'inoltro, per l'errore (`stage`) e per chiudere la lettura del Blob (`source`). */
interface Progress {
  stage: Stage;
  source: ZipSource | null;
}

async function checkAndSend(
  upload: Upload,
  size: number,
  config: Config,
  startedAt: number,
  progress: Progress,
): Promise<Outcome> {
  const session = await login(config);
  const refusal = pageRefusal(upload.fileName, await modsPage(config, session));
  if (refusal !== null) return refused(errorResponse('STATE_CONFLICT', { message: refusal }));
  if (startedAt + UPLOAD_BUDGET_MS - Date.now() < MIN_SEND_MS) {
    return { response: errorResponse('TIMEOUT', { message: TOO_SLOW }), cooldown: true };
  }
  const opened = await openZip(upload.pathname, size, config);
  if (opened instanceof Response) return refused(opened);
  progress.source = opened;
  progress.stage = 'sent';
  const sentAt = Date.now();
  const file = { fileName: upload.fileName, size, content: opened.content };
  const timeoutMs = startedAt + UPLOAD_BUDGET_MS - sentAt;
  const receipt = await uploadMod(config, session, file, { timeoutMs });
  logReceipt(receipt, size, Date.now() - sentAt);
  const deadline = startedAt + VERIFY_DEADLINE_MS;
  return { response: await verified(upload.fileName, config, session, deadline), cooldown: true };
}

const TOO_SLOW =
  'Il server ha risposto troppo piano e il tempo per inviare il file non basta più: nessun file inviato. Riprova tra poco.';

/** Perché la pagina Mod non permette il caricamento (in italiano, con «Nessuna modifica fatta»), o `null` se si può. */
function pageRefusal(fileName: string, page: ModsPage): string | null {
  if (page.serverOnline) {
    return 'La partita risulta accesa: le mod si cambiano a partita ferma. Nessuna modifica fatta.';
  }
  // Le maiuscole non contano: GIANTS e i computer di molti giocatori non distinguono `Mod.zip` da `mod.zip`
  const taken = fileName.toLowerCase();
  if (page.mods.some((mod) => mod.file.toLowerCase() === taken)) {
    return `${fileName.replace(/\.zip$/i, '')} è già sul server: eliminala da «Gestisci» o scegli un altro nome. Nessuna modifica fatta.`;
  }
  return null;
}

// --- Il file dal Blob -------------------------------------------------------------------------

/** Lo zip da inviare a flusso e il modo di chiudere la lettura se non si arriva in fondo. */
interface ZipSource {
  readonly content: AsyncIterable<Uint8Array>;
  close: () => Promise<void>;
}

/**
 * Apre lo zip dal Blob e controlla i primi quattro byte (`PK\x03\x04`): un file che non è uno zip non parte
 * (la validità del contenuto la giudica GIANTS). Il peso deve essere quello già letto da `head`.
 */
async function openZip(
  pathname: string,
  size: number,
  config: Config,
): Promise<ZipSource | Response> {
  try {
    const result = await get(pathname, { access: 'private', token: config.blobReadWriteToken });
    if (result?.statusCode !== 200 || result.blob.size !== size) {
      await result?.stream?.cancel().catch(() => undefined);
      return errorResponse('INVALID_REQUEST', {
        message: 'Il file caricato non è più disponibile: ricaricalo. Nessun file inviato.',
      });
    }
    const reader = result.stream.getReader();
    const close = (): Promise<void> => reader.cancel().catch(() => undefined);
    const first = await readStart(reader);
    if (!startsLikeZip(first)) {
      await close();
      return errorResponse('INVALID_REQUEST', {
        message: 'Il file non sembra uno zip. Nessun file inviato.',
      });
    }
    return { content: chunksOf(first, reader), close };
  } catch (error) {
    return blobFailure(error, config);
  }
}

/** Legge i pezzi iniziali del file fino ad avere almeno quattro byte (o la fine). */
async function readStart(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<Uint8Array[]> {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (bytes < ZIP_START.length) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    bytes += value.byteLength;
  }
  return chunks;
}

function startsLikeZip(chunks: readonly Uint8Array[]): boolean {
  const bytes = new Uint8Array(ZIP_START.length);
  let filled = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, ZIP_START.length - filled);
    bytes.set(part, filled);
    filled += part.byteLength;
  }
  return filled === ZIP_START.length && bytes.every((byte, index) => byte === ZIP_START[index]);
}

/** I pezzi già letti e poi il resto del flusso; se chi legge si ferma prima, chiude la lettura dal Blob. */
async function* chunksOf(
  first: readonly Uint8Array[],
  reader: ReadableStreamDefaultReader<Uint8Array>,
): AsyncGenerator<Uint8Array> {
  try {
    yield* first;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** Un errore della libreria del Blob: il file non c'è più (richiesta non valida) o il servizio non risponde. */
function blobFailure(error: unknown, config: Config): Response {
  if (error instanceof BlobNotFoundError) {
    return errorResponse('INVALID_REQUEST', {
      message: 'Il file caricato non è più sul sito: ricaricalo. Nessun file inviato.',
    });
  }
  console.error(redact(error instanceof Error ? error.message : 'errore del Blob', config));
  return errorResponse('COMMAND_FAILED', {
    message:
      'Non riesco a leggere il file caricato dal sito. Nessun file inviato: riprova tra poco.',
  });
}

/** Cancella il Blob: se non riesce lo dice nel log, e `ttlDays` lo toglie comunque entro un giorno. */
async function removeBlob(pathname: string, config: Config): Promise<void> {
  try {
    await del(pathname, {
      token: config.blobReadWriteToken,
      abortSignal: AbortSignal.timeout(DELETE_TIMEOUT_MS),
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'errore del Blob';
    console.error(redact(`Zip dal sito: Blob non cancellato (scade da solo): ${reason}`, config));
  }
}

// --- Verifica ---------------------------------------------------------------------------------

/**
 * Rilegge la pagina Mod finché il file compare: 200 con l'elenco riletto se c'è, altrimenti `COMMAND_FAILED`.
 * Un errore di lettura vale «non ancora». Il `303` di GIANTS non dice nulla (D-117). Oltre `deadline` (ora in
 * millisecondi) non si aspetta e non si legge più: l'ultima lettura ha solo il tempo che resta.
 */
async function verified(
  fileName: string,
  config: Config,
  session: GiantsSession,
  deadline: number,
): Promise<Response> {
  let last: ModsPage | null = null;
  for (const wait of VERIFY_WAITS_MS) {
    if (deadline - Date.now() - wait < MIN_READ_MS) break;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    const readMs = Math.min(GIANTS_MODS_TIMEOUT_MS, deadline - Date.now());
    const page = await readPage(config, session, readMs);
    if (page === null) continue;
    last = page;
    if (page.mods.some((mod) => mod.file === fileName)) {
      const body: ModsActionResponse = {
        checkedAt: new Date().toISOString(),
        mods: [...page.mods],
      };
      return jsonResponse(body);
    }
  }
  return errorResponse('COMMAND_FAILED', {
    message:
      last === null
        ? "GIANTS ha risposto, ma non sono riuscito a rileggere l'elenco per controllare. Aggiorna l'elenco: se il file non c'è, riprova."
        : "GIANTS ha risposto, ma il file non compare tra le mod. Aspetta un minuto e aggiorna l'elenco: se non c'è, riprova.",
  });
}

/**
 * Una riga nel log della funzione per ogni invio: stato HTTP e percorso del rimando di GIANTS, peso, secondi e
 * velocità. Solo numeri e parole fisse: nessun indirizzo, utente, password, cookie né nome di mod (P-04).
 * Serve a V-17: dice quanto ci mette GIANTS a ricevere uno zip e quindi qual è il limite vero.
 */
function logReceipt(receipt: CommandReceipt, size: number, ms: number): void {
  const redirect = receipt.redirectPath === null ? '' : ` verso ${receipt.redirectPath}`;
  const xStatus = receipt.xStatus === null ? ', senza x-status' : `, x-status ${receipt.xStatus}`;
  const seconds = Math.max(ms, 1) / 1000;
  const speed = size / 1_048_576 / seconds;
  console.info(
    `Zip dal sito: GIANTS ha risposto con lo stato HTTP ${String(receipt.status)}${redirect}${xStatus}; ` +
      `${String(size)} byte in ${seconds.toFixed(1)} s (${speed.toFixed(1)} MB/s)`,
  );
}
