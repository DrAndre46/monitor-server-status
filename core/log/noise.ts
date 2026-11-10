// Rumore ripetitivo del log (T-18; R-41, D-21; 02-design.md §5.1, passo 3).
// Funzione pura, senza I/O: separa i messaggi da spiegare dalle righe che si ripetono a migliaia.
// Non cerca l'origine del rumore: serve l'inventario delle mod, quindi spetta all'attribuzione (T-21).

import type { LogMessage } from './tokenize';

/**
 * Una riga senza livello è rumore se si ripete PIÙ di questo numero di volte con lo stesso testo normalizzato (§5.1).
 * Nei due log di Bisect il massimo osservato è 88 ripetizioni, quindi la soglia non scatta (D-21).
 */
export const NOISE_THRESHOLD = 1000;

/** Righe senza livello con lo stesso testo normalizzato. */
export interface RepeatedLine {
  /** Testo normalizzato (numeri → `N`): ciò che accomuna le ripetizioni. */
  key: string;
  /** Quante volte compare nel log. */
  count: number;
  /** Prima occorrenza nel testo del log, da 1: da qui l'attribuzione cercherà la mod più vicina (T-21). */
  firstLine: number;
  /** Timestamp della prima occorrenza; `null` se compare nell'intestazione. */
  firstTimestamp: string | null;
  /** Testo della prima occorrenza com'è scritto nel log, per mostrare un esempio. */
  example: string;
}

export interface NoiseResult {
  /** I messaggi da spiegare: quelli di partenza senza le righe di rumore, nello stesso ordine. */
  messages: LogMessage[];
  /** I gruppi di rumore, dal più numeroso al meno numeroso. Mostrano solo il totale, non le righe. */
  noise: RepeatedLine[];
  /** Totale delle righe di rumore escluse dai conteggi. */
  noiseCount: number;
}

// Il segno e i decimali stanno nello stesso numero: `-1,5` e `12.75` diventano un solo `N`
const NUMBER = /-?\d+(?:[.,]\d+)?/g;

/** Testo con i numeri sostituiti da `N`, così `Current located pallets 12` e `… 40` sono la stessa riga. */
export function normalizeNoiseText(text: string): string {
  return text.replace(NUMBER, 'N');
}

/**
 * Raggruppa le righe senza livello per testo normalizzato, dal gruppo più numeroso.
 * Le righe con livello (`Error`, `Warning`, `Info`) non entrano: si ripetono ma vanno spiegate e contate (R-41).
 * Serve anche ai test per controllare quanto si ripete ogni riga nei log veri.
 */
export function groupUnlevelled(messages: readonly LogMessage[]): RepeatedLine[] {
  const groups = new Map<string, RepeatedLine>();
  for (const message of messages) {
    if (message.level !== null) continue;
    const key = normalizeNoiseText(message.text);
    const found = groups.get(key);
    if (found) found.count += 1;
    else {
      groups.set(key, {
        key,
        count: 1,
        firstLine: message.line,
        firstTimestamp: message.timestamp,
        example: message.text,
      });
    }
  }
  // `sort` è stabile: a parità di conteggio resta l'ordine di prima comparsa
  return [...groups.values()].sort((a, b) => b.count - a.count);
}

/**
 * Toglie dai messaggi le righe di rumore e le conta (R-41, D-21).
 * Rumore = riga senza livello che si ripete più di `NOISE_THRESHOLD` volte con lo stesso testo normalizzato.
 * Il conteggio per gruppo conta anche le ripetizioni prima del superamento della soglia: sono tutte la stessa riga.
 */
export function filterNoise(messages: readonly LogMessage[]): NoiseResult {
  const noise = groupUnlevelled(messages).filter((group) => group.count > NOISE_THRESHOLD);
  if (noise.length === 0) return { messages: [...messages], noise, noiseCount: 0 };
  const noisy = new Set(noise.map((group) => group.key));
  return {
    messages: messages.filter((m) => m.level !== null || !noisy.has(normalizeNoiseText(m.text))),
    noise,
    noiseCount: noise.reduce((total, group) => total + group.count, 0),
  };
}
