// Ora locale del browser, 24 ore: gli orari del log arrivano in ISO e si mostrano nel fuso di chi guarda (D-71)
const TIME = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });

// Giorno e mese, es. «12/11»: si antepongono all'ora quando non è il giorno di riferimento
const DAY_MONTH = new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'numeric' });

// Un decimale al massimo, con la virgola: «1,2 MB»
const MEGABYTES = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 });

const KB = 1024;
const MB = KB * 1024;
const GB = MB * 1024;

/** «21:08» da un orario ISO, nel fuso del browser; `null` se manca o non si legge. */
export function formatTime(iso: string | null): string | null {
  if (iso === null) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : TIME.format(date);
}

/**
 * «21:08» se l'orario cade nello stesso giorno del riferimento, altrimenti «12/11 21:08» (P-09: una
 * sessione del server può durare più giorni e l'ora da sola inganna). Fuso del browser; `null` se manca,
 * non si legge o il riferimento non si legge.
 */
export function formatTimeOnDay(iso: string | null, referenceIso: string): string | null {
  const time = formatTime(iso);
  const reference = new Date(referenceIso);
  if (iso === null || time === null || Number.isNaN(reference.getTime())) return time;
  const date = new Date(iso);
  return date.toDateString() === reference.toDateString()
    ? time
    : `${DAY_MONTH.format(date)} ${time}`;
}

/** Testo senza maiuscole né accenti, per le ricerche: «citta» trova anche «Città». */
export function normalizeSearch(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('it-IT');
}

/** Dimensione di un file, es. «612 KB», «1,2 MB» o «1 GB». */
export function formatSize(bytes: number): string {
  if (bytes < KB) return `${bytes} byte`;
  if (bytes < MB) return `${Math.round(bytes / KB)} KB`;
  if (bytes < GB) return `${MEGABYTES.format(bytes / MB)} MB`;
  return `${MEGABYTES.format(bytes / GB)} GB`;
}
