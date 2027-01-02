// Orari del log in ISO (T-22; R-41, V-13, D-71; 02-design.md §3.1).
// I timestamp del log e l'ora nel nome del file sono scritti senza fuso: li interpreta `SERVER_TIMEZONE`
// (UTC su Bisect, V-13). Qui si convertono in ISO UTC e il browser li mostra nel proprio fuso.
// Funzione pura, senza I/O.

const STAMP = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})\.(\d{3})$/;
const FILE_NAME = /^log_(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})\.txt$/;

/** Converte un timestamp del log in ISO UTC; `null` se è `null` o non ha la forma `AAAA-MM-GG HH:mm:ss.SSS`. */
export type IsoConverter = (timestamp: string | null) => string | null;

/**
 * L'ora del nome del file (`log_AAAA-MM-GG_HH-mm-ss.txt`) scritta come un timestamp del log, per convertirla
 * con lo stesso fuso; `null` se il nome ha un'altra forma.
 */
export function fileNameTimestamp(fileName: string): string | null {
  const match = FILE_NAME.exec(fileName);
  return match === null ? null : `${match[1]} ${match[2]}:${match[3]}:${match[4]}.000`;
}

/**
 * Convertitore per il fuso IANA `timeZone` (per esempio `UTC` o `Europe/Rome`). Lancia `RangeError` se il fuso non
 * esiste: `loadConfig` lo ha già controllato.
 */
export function createIsoConverter(timeZone: string): IsoConverter {
  const offsetAt = zoneOffsetReader(timeZone);
  return (timestamp) => {
    const match = timestamp === null ? null : STAMP.exec(timestamp);
    if (match === null) return null;
    const [year = NaN, month = NaN, day = NaN, hour, minute, second, ms] = match
      .slice(1)
      .map(Number);
    const wall = Date.UTC(year, month - 1, day, hour, minute, second, ms);
    // `Date.UTC` non rifiuta un mese 13 o un giorno 45: li sposta nel mese dopo. Un orario così non è del log
    if (new Date(wall).getUTCMonth() !== month - 1 || new Date(wall).getUTCDate() !== day) {
      return null;
    }
    // L'offset si legge all'istante vero, che non si conosce: si parte dall'ora scritta e si corregge una volta.
    // A cavallo di un cambio dell'ora (legale) il secondo passaggio evita l'errore di un'ora del primo.
    const approximate = wall - offsetAt(wall);
    return new Date(wall - offsetAt(approximate)).toISOString();
  };
}

/** Differenza (ora del fuso − UTC) in millisecondi a un dato istante. */
function zoneOffsetReader(timeZone: string): (instantMs: number) => number {
  if (timeZone === 'UTC') return () => 0;
  const format = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23', // mezzanotte come 0 e non 24
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });
  return (instantMs) => {
    const parts = new Map<string, number>();
    for (const part of format.formatToParts(instantMs)) parts.set(part.type, Number(part.value));
    // Le parti ci sono sempre, perché `format` le chiede: se ne mancasse una, NaN fa fallire la conversione
    const read = (type: string): number => parts.get(type) ?? NaN;
    const local = Date.UTC(
      read('year'),
      read('month') - 1,
      read('day'),
      read('hour'),
      read('minute'),
      read('second'),
    );
    // Il formato arriva ai secondi: si toglie dall'istante la parte dei millisecondi
    return local - Math.floor(instantMs / 1000) * 1000;
  };
}
