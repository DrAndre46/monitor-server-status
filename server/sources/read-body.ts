// Lettura del corpo di una risposta con un limite di byte (§6.4, D-53, D-76), per il feed e l'interfaccia GIANTS.
// Chi chiama dà l'errore da lanciare oltre il limite: ogni client ha il suo, a testo fisso (P-04).

/**
 * Legge il corpo un pezzo alla volta e si ferma appena supera `maxBytes`, senza scaricarlo tutto: allora lancia
 * l'errore di `tooLarge`.
 */
export async function readLimited(
  response: Response,
  maxBytes: number,
  tooLarge: () => Error,
): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(response.headers.get('Content-Length')) > maxBytes) {
    await discardBody(response);
    throw tooLarge();
  }
  if (response.body === null) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return joinChunks(chunks, bytes);
    bytes += value.byteLength;
    if (bytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
}

/** Legge come testo solo l'inizio, almeno `limit` byte se ci sono, e chiude la connessione: il resto non serve. */
export async function readPrefix(response: Response, limit: number): Promise<string> {
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (bytes < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    chunks.push(value);
  }
  await reader.cancel().catch(() => undefined);
  return new TextDecoder('utf-8').decode(joinChunks(chunks, bytes));
}

/** Il corpo non letto va chiuso, altrimenti la connessione resta occupata fino al timeout. */
export async function discardBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

// Un solo blocco di byte: un carattere diviso tra due pezzi si decodifica intero
function joinChunks(chunks: readonly Uint8Array[], length: number): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return joined;
}
