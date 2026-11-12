// Ora locale del browser, 24 ore: gli orari del log arrivano in ISO e si mostrano nel fuso di chi guarda (D-71)
const TIME = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });

// Un decimale al massimo, con la virgola: «1,2 MB»
const MEGABYTES = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 });

const KB = 1024;
const MB = KB * 1024;

/** «21:08» da un orario ISO, nel fuso del browser; `null` se manca o non si legge. */
export function formatTime(iso: string | null): string | null {
  if (iso === null) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : TIME.format(date);
}

/** Dimensione di un file, es. «612 KB» o «1,2 MB». */
export function formatSize(bytes: number): string {
  if (bytes < KB) return `${bytes} byte`;
  if (bytes < MB) return `${Math.round(bytes / KB)} KB`;
  return `${MEGABYTES.format(bytes / MB)} MB`;
}
