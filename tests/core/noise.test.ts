import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  filterNoise,
  groupUnlevelled,
  normalizeNoiseText,
  NOISE_THRESHOLD,
} from '../../core/log/noise';
import { tokenizeLog } from '../../core/log/tokenize';
import { itemAt } from '../support/item-at';

// I log di Bisect non hanno il rumore `Current located pallets` (01-requisiti.md, F-LOG): il caso positivo si prova
// su righe sintetiche, mentre i due log veri servono a dimostrare che la soglia non scatta.
const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
const readLog = (name: string): string => readFileSync(join(fixtures, name), 'utf8');

const PALLETS = 'Current located pallets';

/** Orario `2026-10-28 23:MM:SS.000` che cresce con l'indice, così ogni riga ha un timestamp. */
function stamp(index: number): string {
  const minutes = String(Math.floor(index / 60) % 60).padStart(2, '0');
  const seconds = String(index % 60).padStart(2, '0');
  return `2026-10-28 23:${minutes}:${seconds}.000`;
}

/** Log sintetico: una riga per voce, nello stesso formato del log vero (due spazi dopo il timestamp). */
function logOf(bodies: readonly string[]): string {
  return bodies.map((body, i) => `${stamp(i)}  ${body}`).join('\n') + '\n';
}

/** `n` righe `Current located pallets <numero>`, con numeri diversi a ogni riga. */
function palletLines(n: number): string[] {
  return Array.from({ length: n }, (_, i) => `${PALLETS} ${i * 7 + 1}`);
}

const run = (bodies: readonly string[]) => filterNoise(tokenizeLog(logOf(bodies)).messages);

describe('normalizeNoiseText', () => {
  it('sostituisce i numeri con N, anche con segno e decimali', () => {
    expect(normalizeNoiseText(`${PALLETS} 12`)).toBe(`${PALLETS} N`);
    expect(normalizeNoiseText('x -1,5 y 12.75 z 3')).toBe('x N y N z N');
  });

  it('lascia invariato un testo senza numeri', () => {
    expect(normalizeNoiseText('Load mod: Screenshot')).toBe('Load mod: Screenshot');
  });
});

describe('filterNoise su righe sintetiche', () => {
  it('riconosce `Current located pallets` + numero come rumore, lo conta e non lo mostra', () => {
    const result = run(palletLines(NOISE_THRESHOLD + 1));
    expect(result.messages).toEqual([]);
    expect(result.noiseCount).toBe(NOISE_THRESHOLD + 1);
    expect(result.noise).toHaveLength(1);
    expect(result.noise[0]).toMatchObject({
      key: `${PALLETS} N`,
      count: NOISE_THRESHOLD + 1,
      firstLine: 1,
      firstTimestamp: stamp(0),
      example: `${PALLETS} 1`,
    });
  });

  it('la soglia è "più di 1000": a 1000 ripetizioni la riga resta tra i messaggi', () => {
    const result = run(palletLines(NOISE_THRESHOLD));
    expect(result.noise).toEqual([]);
    expect(result.noiseCount).toBe(0);
    expect(result.messages).toHaveLength(NOISE_THRESHOLD);
  });

  it('toglie solo il rumore e tiene gli altri messaggi nello stesso ordine', () => {
    const bodies = [
      'Load mod: FS25_Esempio',
      ...palletLines(600),
      'Warning: qualcosa non va',
      ...palletLines(500),
      'Error: altro problema',
    ];
    const result = run(bodies);
    expect(result.noiseCount).toBe(1100);
    expect(result.messages.map((m) => m.text)).toEqual([
      'Load mod: FS25_Esempio',
      'Warning: qualcosa non va',
      'Error: altro problema',
    ]);
    // La prima occorrenza è quella dopo `Load mod:`: da qui T-21 cercherà l'origine
    expect(itemAt(result.noise, 0).firstLine).toBe(2);
    expect(itemAt(result.noise, 0).firstTimestamp).toBe(stamp(1));
  });

  it('non tocca le righe con livello, nemmeno se si ripetono oltre la soglia (vanno spiegate)', () => {
    const bodies = Array.from(
      { length: NOISE_THRESHOLD + 500 },
      (_, i) => `Warning: ${PALLETS} ${i}`,
    );
    const result = run(bodies);
    expect(result.noise).toEqual([]);
    expect(result.messages).toHaveLength(NOISE_THRESHOLD + 500);
  });

  it('tiene separati i gruppi con testo diverso e li ordina dal più numeroso', () => {
    const result = run([...palletLines(1002), ...Array.from({ length: 1005 }, () => 'Tick 5')]);
    expect(result.noise.map((g) => [g.key, g.count])).toEqual([
      ['Tick N', 1005],
      [`${PALLETS} N`, 1002],
    ]);
    expect(result.noiseCount).toBe(2007);
    expect(result.messages).toEqual([]);
  });

  it('non unisce ripetizioni sotto la soglia di testi diversi', () => {
    // 600 + 600 righe che, sommate, superano la soglia ma non sono la stessa riga
    const result = run([...palletLines(600), ...Array.from({ length: 600 }, () => 'Tick 5')]);
    expect(result.noise).toEqual([]);
    expect(result.messages).toHaveLength(1200);
  });

  it('un tag senza livello conta come riga senza livello', () => {
    const bodies = Array.from(
      { length: NOISE_THRESHOLD + 1 },
      (_, i) => `[FS25_Esempio] pallet ${i}`,
    );
    const result = run(bodies);
    expect(result.noise).toHaveLength(1);
    expect(result.messages).toEqual([]);
  });

  it('con un log vuoto non c’è rumore', () => {
    expect(filterNoise([])).toEqual({ messages: [], noise: [], noiseCount: 0 });
  });

  it('non cambia i messaggi di partenza', () => {
    const { messages } = tokenizeLog(logOf(palletLines(NOISE_THRESHOLD + 1)));
    const copy = structuredClone(messages);
    filterNoise(messages);
    expect(messages).toEqual(copy);
  });
});

describe('filterNoise sui log di Bisect', () => {
  const NAMES = ['log_2026-10-28_23-54-48.txt', 'log_2026-10-28_22-19-16.txt'];

  for (const name of NAMES) {
    describe(name, () => {
      const { messages } = tokenizeLog(readLog(name));

      it('nessuna riga senza livello supera 100 ripetizioni, quindi la soglia non scatta', () => {
        // Conteggio indipendente fatto a parte con awk sul file: 88 al massimo
        const top = itemAt(groupUnlevelled(messages), 0);
        expect(top.count).toBeLessThanOrEqual(100);
        expect(top.count).toBeLessThan(NOISE_THRESHOLD);
      });

      it('non riconosce rumore e lascia tutti i messaggi com’erano', () => {
        const result = filterNoise(messages);
        expect(result.noise).toEqual([]);
        expect(result.noiseCount).toBe(0);
        expect(result.messages).toEqual(messages);
      });
    });
  }

  it('il rumore non cambia con la fine riga CRLF', () => {
    const lf = readLog('log_2026-10-28_23-54-48.txt');
    const crlf = lf.replace(/\n/g, '\r\n');
    expect(filterNoise(tokenizeLog(crlf).messages)).toEqual(filterNoise(tokenizeLog(lf).messages));
  });
});
