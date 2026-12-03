import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogAnalysis } from '../../../shared/api-types';
import { AnalysisStore } from '../core/analysis-store';
import { UNKNOWN, group, report, rule, sampleAnalysis } from '../core/analysis.testing';
import { provideFakeCharts } from '../shared/chart-canvas.testing';
import { LogSummaryPanel } from './log-summary-panel';

// AnalysisStore finto: il pannello legge questi signal e chiama analyze(), nessuna richiesta HTTP
const analysis = signal<LogAnalysis | null>(null);
const error = signal<string | null>(null);
const loading = signal(false);
const cooldownSec = signal(0);
const analyze = vi.fn();

// Orario locale del computer di prova, così il risultato non dipende dal fuso
const at = (hours: number, minutes: number): string =>
  new Date(2026, 10, 12, hours, minutes).toISOString();

async function render(value: LogAnalysis | null): Promise<HTMLElement> {
  analysis.set(value);
  const fixture = TestBed.createComponent(LogSummaryPanel);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

function text(element: Element | null | undefined): string {
  return element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

describe('LogSummaryPanel', () => {
  beforeEach(() => {
    error.set(null);
    loading.set(false);
    cooldownSec.set(0);
    analyze.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideFakeCharts().providers,
        { provide: AnalysisStore, useValue: { analysis, error, loading, cooldownSec, analyze } },
      ],
    });
  });

  describe('senza analisi (R-14)', () => {
    it('dice come fare e mette il pulsante in evidenza', async () => {
      const element = await render(null);

      expect(text(element.querySelector('h2'))).toBe('Ultimo log');
      expect(text(element.querySelector('.empty'))).toBe('Nessuna analisi: usa «Analizza log».');
      expect(text(element.querySelector('.hint'))).toContain('legge l’ultimo log del server');
      expect(element.querySelector('app-analyze-button .btn-primary')).not.toBeNull();
    });

    it('non mostra né grafici, né problemi, né il link al Log', async () => {
      const element = await render(null);

      expect(element.querySelector('app-chart-canvas')).toBeNull();
      expect(element.querySelector('.problems')).toBeNull();
      expect(element.querySelector('a')).toBeNull();
      expect(element.querySelector('.meta')).toBeNull();
    });
  });

  describe('con un’analisi', () => {
    it('mostra ora, file e dimensione dell’analisi, e il pulsante non è più in evidenza', async () => {
      const element = await render(sampleAnalysis({ analyzedAt: at(21, 8) }));

      expect(text(element.querySelector('.meta'))).toBe(
        'Analizzato alle 21:08 · log_2026-11-12_18-58-59.txt · 719 KB',
      );
      expect(element.querySelector('.empty')).toBeNull();
      expect(element.querySelector('app-analyze-button .btn-primary')).toBeNull();
    });

    it('mostra l’ultimo salvataggio, se è noto', async () => {
      const element = await render(
        sampleAnalysis({
          session: { startedAt: null, enteredGameplayAt: null, lastSaveAt: at(20, 41) },
        }),
      );

      expect(Array.from(element.querySelectorAll('.meta')).map(text)).toContain(
        'Ultimo salvataggio alle 20:41',
      );
    });

    it('senza ultimo salvataggio la riga non c’è', async () => {
      const element = await render(
        sampleAnalysis({ session: { startedAt: null, enteredGameplayAt: null, lastSaveAt: null } }),
      );

      expect(element.querySelectorAll('.meta')).toHaveLength(1);
    });

    it('mostra la ciambella dei messaggi per impatto con il totale al centro e la legenda', async () => {
      const element = await render(sampleAnalysis());

      const ring = element.querySelector('app-chart-canvas.impact');
      expect(text(ring?.querySelector('.title'))).toBe('Messaggi per impatto');
      expect(text(ring?.querySelector('.center'))).toBe('750');
      expect(Array.from(ring?.querySelectorAll('.item') ?? []).map(text)).toEqual([
        'Alto 212',
        'Medio 148',
        'Basso 390',
      ]);
      expect(ring?.querySelector('canvas')?.getAttribute('aria-label')).toContain('in tutto 750');
    });

    it('mostra le barre delle 3 mod peggiori, con il totale di ognuna', async () => {
      const element = await render(
        sampleAnalysis({
          mods: {
            presentCount: 5,
            addedCount: 5,
            dlcCount: 0,
            reports: [
              report('FS25_Quarta', { basso: 1 }),
              report('FS25_Prima', { alto: 5, medio: 2 }),
              report('FS25_Terza', { alto: 1 }),
              report('FS25_Seconda', { alto: 3, basso: 4 }),
            ],
          },
        }),
      );

      const bars = element.querySelectorAll('app-chart-canvas')[1];
      expect(text(bars?.querySelector('.title'))).toBe('Mod con più problemi');
      expect(
        Array.from(bars?.querySelectorAll('.row') ?? []).map((row) =>
          text(row.querySelector('.head')),
        ),
      ).toEqual(['FS25_Prima 7', 'FS25_Seconda 7', 'FS25_Terza 1']);
    });

    it('senza mod con messaggi lo dice, senza disegnare le barre', async () => {
      const element = await render(
        sampleAnalysis({
          mods: { presentCount: 1, addedCount: 1, dlcCount: 0, reports: [report('FS25_Vuota')] },
        }),
      );

      expect(element.querySelectorAll('app-chart-canvas')).toHaveLength(1);
      expect(text(element)).toContain('Nessuna mod con messaggi nel log.');
    });

    it('mostra i 3 problemi più frequenti: prima l’impatto, poi i messaggi', async () => {
      const element = await render(
        sampleAnalysis({
          groups: [
            group({ rule: rule({ title: 'Basso enorme', impact: 'basso' }), count: 999 }),
            group({ rule: null, count: 5000 }),
            group({ rule: rule({ title: 'Medio', impact: 'medio' }), count: 22 }),
            group({ rule: rule({ title: 'Alto poco', impact: 'alto' }), count: 7 }),
            group({ rule: rule({ title: 'Alto tanto', impact: 'alto' }), count: 60 }),
          ],
        }),
      );

      const titles = Array.from(element.querySelectorAll('.problem')).map((item) =>
        text(item.querySelector('.title')),
      );
      expect(titles).toEqual(['Alto tanto', 'Alto poco', 'Medio']);
    });

    it('ogni problema ha impatto, titolo, ×conteggio, mod e spiegazione', async () => {
      const element = await render(
        sampleAnalysis({
          groups: [
            group({
              rule: rule({
                title: 'File mancante nella mod',
                impact: 'alto',
                explanation: 'Manca un file: la mod può restare senza texture.',
              }),
              count: 60,
            }),
          ],
        }),
      );

      const item = element.querySelector('.problem');
      expect(text(item?.querySelector('.badge'))).toBe('Alto');
      expect(text(item?.querySelector('.title'))).toBe('File mancante nella mod');
      expect(text(item?.querySelector('.count'))).toBe('×60');
      expect(text(item?.querySelector('.detail'))).toBe(
        'FS25_Crai2 · Manca un file: la mod può restare senza texture.',
      );
      expect(item?.querySelector('.detail')?.getAttribute('title')).toBe(
        'Manca un file: la mod può restare senza texture.',
      );
    });

    it('il punto del badge usa il colore dell’impatto, da una variabile CSS', async () => {
      const element = await render(
        sampleAnalysis({
          groups: [
            group({ rule: rule({ title: 'A', impact: 'alto' }) }),
            group({ rule: rule({ title: 'M', impact: 'medio' }) }),
            group({ rule: rule({ title: 'B', impact: 'basso' }) }),
          ],
        }),
      );

      const colors = Array.from(element.querySelectorAll<HTMLElement>('.problem .badge')).map(
        (badge) => badge.style.getPropertyValue('--impact-color'),
      );
      expect(colors).toEqual(['var(--impact-high)', 'var(--impact-medium)', 'var(--impact-low)']);
    });

    it('una mod sconosciuta si chiama «Gioco / sconosciuta» e una dedotta mostra il solo nome (D-92)', async () => {
      const element = await render(
        sampleAnalysis({
          groups: [
            group({ rule: rule({ title: 'A' }), attribution: UNKNOWN, count: 30 }),
            group({
              rule: rule({ title: 'B' }),
              attribution: { mod: 'FS25_Vehicle_Years', certainty: 'probabile', method: 'stack' },
              count: 20,
            }),
            group({ rule: rule({ title: 'C' }), count: 10 }),
          ],
        }),
      );

      const mods = Array.from(element.querySelectorAll('.problem .detail')).map(
        (detail) => text(detail).split(' · ')[0],
      );
      expect(mods).toEqual(['Gioco / sconosciuta', 'FS25_Vehicle_Years', 'FS25_Crai2']);
    });

    it('senza gruppi spiegati dalle regole lo dice', async () => {
      const element = await render(sampleAnalysis({ groups: [group({ rule: null })] }));

      expect(element.querySelector('.problems')).toBeNull();
      expect(text(element)).toContain('Nessun messaggio spiegato dalle regole.');
    });

    it('ha il link «Apri il Log» verso la pagina Log', async () => {
      const element = await render(sampleAnalysis());

      const link = element.querySelector('a');
      expect(text(link)).toBe('Apri il Log');
      expect(link?.getAttribute('href')).toBe('/log');
    });

    it('le parti stanno in questo ordine: riga dell’analisi, ciambella, barre, problemi, link (D-69)', async () => {
      const element = await render(sampleAnalysis());

      const parts = Array.from(
        element.querySelectorAll('.meta, app-chart-canvas, .problems, .more'),
      );
      const kinds = parts.map((part) =>
        part.matches('app-chart-canvas') ? text(part.querySelector('.title')) : part.className,
      );
      expect(kinds).toEqual([
        'meta',
        'meta',
        'Messaggi per impatto',
        'Mod con più problemi',
        'problems',
        'more',
      ]);
    });
  });

  describe('pulsante e conto alla rovescia (R-40)', () => {
    it('«Analizza log» chiede l’analisi allo store', async () => {
      const element = await render(null);
      element.querySelector<HTMLButtonElement>('app-analyze-button button')?.click();

      expect(analyze).toHaveBeenCalledTimes(1);
    });

    it('mostra la barra di avanzamento solo durante la richiesta (E, D-94)', async () => {
      const element = await render(null);
      expect(element.querySelector('[role="progressbar"]')).toBeNull();

      loading.set(true);
      const busy = await render(null);
      expect(busy.querySelector('[role="progressbar"]')?.getAttribute('aria-label')).toBe(
        'Analisi del log in corso',
      );
    });

    it('durante la richiesta mostra l’avanzamento e il pulsante è spento', async () => {
      loading.set(true);
      const element = await render(null);

      const button = element.querySelector<HTMLButtonElement>('app-analyze-button button');
      expect(text(button)).toBe('Analisi in corso…');
      expect(button?.getAttribute('aria-disabled')).toBe('true');
    });

    it('durante l’attesa mostra i secondi mancanti e un clic non fa nulla', async () => {
      cooldownSec.set(42);
      const element = await render(sampleAnalysis());

      const button = element.querySelector<HTMLButtonElement>('app-analyze-button button');
      expect(text(button)).toBe('Riprova tra 42 s');
      button?.click();
      expect(analyze).not.toHaveBeenCalled();
    });
  });

  describe('errori (R-40)', () => {
    it('mostra l’errore in italiano come avviso e lascia visibile l’analisi precedente', async () => {
      error.set('Il pannello del server GIANTS ha rifiutato l’accesso. Il sito funziona: riprova.');
      const element = await render(sampleAnalysis({ analyzedAt: at(21, 8) }));

      const alert = element.querySelector('[role="alert"]');
      expect(text(alert)).toContain('Il sito funziona');
      expect(text(element.querySelector('.meta'))).toContain('Analizzato alle 21:08');
      expect(element.querySelector('.problems')).not.toBeNull();
    });

    it('senza analisi precedente l’errore sta sopra l’invito a usare «Analizza log»', async () => {
      error.set('Il log del server non è raggiungibile in questo momento.');
      const element = await render(null);

      expect(text(element.querySelector('[role="alert"]'))).toContain('non è raggiungibile');
      expect(text(element.querySelector('.empty'))).toBe('Nessuna analisi: usa «Analizza log».');
    });

    it('senza errori non c’è nessun avviso', async () => {
      const element = await render(sampleAnalysis());

      expect(element.querySelector('[role="alert"]')).toBeNull();
    });
  });
});
