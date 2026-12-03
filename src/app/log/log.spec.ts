import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogAnalysis, MessageGroup } from '../../../shared/api-types';
import { AnalysisStore } from '../core/analysis-store';
import { UNKNOWN, group, rule, sampleAnalysis } from '../core/analysis.testing';
import { Log } from './log';

// AnalysisStore finto: la pagina legge solo `analysis`, che in produzione viene dalla Home (T-23)
const analysis = signal<LogAnalysis | null>(null);

const GROUPS: MessageGroup[] = [
  group({
    rule: rule({ title: 'File mancante nella mod', impact: 'alto' }),
    count: 60,
    examples: [{ text: 'manca una texture', stack: [] }],
  }),
  group({
    rule: rule({
      title: 'Parametro non valido',
      impact: 'medio',
      explanation: 'Un valore è fuori dai limiti.',
    }),
    level: 'Warning',
    attribution: { mod: 'FS25_Alfa', certainty: 'certa', method: 'citazione' },
    count: 4,
  }),
  group({
    rule: null,
    level: 'Warning',
    attribution: UNKNOWN,
    count: 7,
    examples: [{ text: 'Messaggio mai visto', stack: [] }],
  }),
];

let harness: RouterTestingHarness;

// Apre /log con l'indirizzo dato e restituisce la pagina
async function open(url = '/log'): Promise<HTMLElement> {
  await harness.navigateByUrl(url, Log);
  await harness.fixture.whenStable();
  return harness.routeNativeElement as HTMLElement;
}

function text(element: Element | null | undefined): string {
  return element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

const modNames = (page: HTMLElement): string[] =>
  Array.from(page.querySelectorAll('details.mod .mod-name')).map((name) => text(name));

const summary = (page: HTMLElement): string => text(page.querySelector('[role="status"]'));

function select(page: HTMLElement, id: string): HTMLSelectElement {
  const element = page.querySelector<HTMLSelectElement>(`#${id}`);
  if (element === null) throw new Error(`menu ${id} mancante`);
  return element;
}

async function choose(page: HTMLElement, id: string, value: string): Promise<void> {
  const menu = select(page, id);
  menu.value = value;
  menu.dispatchEvent(new Event('change'));
  await harness.fixture.whenStable();
}

async function type(page: HTMLElement, value: string): Promise<void> {
  const input = page.querySelector<HTMLInputElement>('input[type="search"]');
  if (input === null) throw new Error('campo di ricerca mancante');
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await harness.fixture.whenStable();
}

async function pickImpact(page: HTMLElement, value: string): Promise<void> {
  page.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)?.click();
  await harness.fixture.whenStable();
}

describe('Log', () => {
  beforeEach(async () => {
    analysis.set(sampleAnalysis({ groups: GROUPS }));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'log', component: Log }]),
        { provide: AnalysisStore, useValue: { analysis } },
      ],
    });
    harness = await RouterTestingHarness.create();
  });

  describe('senza analisi', () => {
    beforeEach(() => analysis.set(null));

    it('dice di usare «Analizza log» nella Home e porta lì', async () => {
      const page = await open();

      expect(text(page.querySelector('.empty'))).toBe(
        'Nessuna analisi: usa «Analizza log» nella Home.',
      );
      expect(page.querySelector('a.btn')?.getAttribute('href')).toBe('/');
    });

    it('non mostra filtri, elenco né ora dell’analisi', async () => {
      const page = await open();

      expect(page.querySelector('app-log-filters')).toBeNull();
      expect(page.querySelector('details')).toBeNull();
      expect(page.querySelector('.read-at')).toBeNull();
    });

    it('non fa cadere la pagina nemmeno con ?mod=', async () => {
      const page = await open('/log?mod=FS25_Crai2');

      expect(text(page.querySelector('.empty'))).toContain('Nessuna analisi');
    });
  });

  describe('con un’analisi', () => {
    it('mostra l’ora e il file dell’analisi, il riepilogo e una sezione per mod (R-05, R-43)', async () => {
      const page = await open();

      expect(text(page.querySelector('h2'))).toBe('Messaggi del log');
      expect(text(page.querySelector('.read-at'))).toMatch(
        /^Analizzato alle \d{2}:\d{2} · log_2026-11-12_18-58-59\.txt$/,
      );
      expect(summary(page)).toBe('71 messaggi in 3 gruppi');
      expect(modNames(page)).toEqual(['FS25_Crai2', 'FS25_Alfa', 'Gioco / sconosciuta']);
    });

    it('con zero errori e avvisi lo dice', async () => {
      analysis.set(sampleAnalysis({ groups: [] }));
      const page = await open();

      expect(summary(page)).toBe('Nessun errore né avviso nell’ultimo log.');
      expect(page.querySelector('details')).toBeNull();
    });
  });

  describe('filtri (R-43)', () => {
    it('per impatto; il riepilogo dice quanti messaggi restano su quanti', async () => {
      const page = await open();
      await pickImpact(page, 'medio');

      expect(modNames(page)).toEqual(['FS25_Alfa']);
      expect(summary(page)).toBe('4 messaggi in 1 gruppo (su 71)');
    });

    it('i non classificati si vedono scegliendo «Non classificati»', async () => {
      const page = await open();
      await pickImpact(page, 'non-classificati');

      expect(modNames(page)).toEqual(['Gioco / sconosciuta']);
    });

    it('per livello', async () => {
      const page = await open();
      await choose(page, 'log-level', 'Warning');

      expect(modNames(page)).toEqual(['FS25_Alfa', 'Gioco / sconosciuta']);
    });

    it('per testo', async () => {
      const page = await open();
      await type(page, 'TEXTURE');

      expect(modNames(page)).toEqual(['FS25_Crai2']);
    });

    it('i numeri di «Impatto» seguono ricerca, mod e livello, non l’impatto scelto (D-99)', async () => {
      const page = await open();
      const impacts = (): string[] =>
        Array.from(page.querySelectorAll('.option')).map((option) => text(option));
      const all = ['Tutti 71', 'Alto 60', 'Medio 4', 'Basso 0', 'Non classificati 7'];
      expect(impacts()).toEqual(all);

      await type(page, 'texture');
      expect(impacts()).toEqual([
        'Tutti 60',
        'Alto 60',
        'Medio 0',
        'Basso 0',
        'Non classificati 0',
      ]);

      await type(page, '');
      await choose(page, 'log-level', 'Warning');
      const warnings = ['Tutti 11', 'Alto 0', 'Medio 4', 'Basso 0', 'Non classificati 7'];
      expect(impacts()).toEqual(warnings);

      await pickImpact(page, 'medio');
      expect(impacts()).toEqual(warnings);
      expect(summary(page)).toBe('4 messaggi in 1 gruppo (su 71)');
    });

    it('il menu «Mod» segue ricerca e livello e tiene la mod scelta anche con 0 (D-100)', async () => {
      const page = await open();
      const options = (): string[] =>
        Array.from(select(page, 'log-mod').options).map((option) => text(option));
      const all = ['Tutte le mod', 'FS25_Crai2 (60)', 'FS25_Alfa (4)', 'Gioco / sconosciuta (7)'];
      expect(options()).toEqual(all);

      await type(page, 'texture');
      expect(options()).toEqual(['Tutte le mod', 'FS25_Crai2 (60)']);

      await type(page, '');
      await choose(page, 'log-mod', 'FS25_Alfa');
      await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/log?mod=FS25_Alfa'));
      await harness.fixture.whenStable();
      expect(options()).toEqual(all);

      await type(page, 'texture');
      expect(options()).toEqual(['Tutte le mod', 'FS25_Crai2 (60)', 'FS25_Alfa (0)']);
      expect(select(page, 'log-mod').value).toBe('FS25_Alfa');
    });

    it('i filtri valgono insieme e «Azzera i filtri» li toglie tutti', async () => {
      const page = await open();
      await choose(page, 'log-level', 'Warning');
      await pickImpact(page, 'alto');

      expect(summary(page)).toBe('Nessun messaggio con questi filtri.');
      expect(page.querySelector('details')).toBeNull();

      page.querySelector<HTMLButtonElement>('.reset')?.click();
      await harness.fixture.whenStable();

      expect(modNames(page)).toHaveLength(3);
      expect(select(page, 'log-level').value).toBe('');
      expect(page.querySelector('.reset')).toBeNull();
    });
  });

  describe('?mod= (R-43, D-83)', () => {
    it('arrivando da un link la pagina è già filtrata sulla mod, con la sezione aperta', async () => {
      const page = await open('/log?mod=FS25_Alfa');

      expect(modNames(page)).toEqual(['FS25_Alfa']);
      expect(select(page, 'log-mod').value).toBe('FS25_Alfa');
      expect(page.querySelector<HTMLDetailsElement>('details.mod')?.open).toBe(true);
    });

    it('«Gioco / sconosciuta» si scrive con quel testo', async () => {
      const page = await open(`/log?mod=${encodeURIComponent('Gioco / sconosciuta')}`);

      expect(modNames(page)).toEqual(['Gioco / sconosciuta']);
    });

    it('una mod senza messaggi resta scelta nel menu e la pagina lo dice', async () => {
      const page = await open('/log?mod=FS25_Assente');

      expect(select(page, 'log-mod').value).toBe('FS25_Assente');
      expect(summary(page)).toBe('Nessun messaggio per «FS25_Assente» nell’ultimo log.');
    });

    it('un ?mod= vuoto è come nessun filtro', async () => {
      const page = await open('/log?mod=');

      expect(modNames(page)).toHaveLength(3);
    });

    it('scegliendo una mod l’indirizzo si aggiorna, senza voci di cronologia in più', async () => {
      const page = await open();
      const router = TestBed.inject(Router);
      const length = window.history.length;

      await choose(page, 'log-mod', 'FS25_Alfa');
      await vi.waitFor(() => expect(router.url).toBe('/log?mod=FS25_Alfa'));
      await harness.fixture.whenStable();

      expect(modNames(page)).toEqual(['FS25_Alfa']);
      expect(window.history.length).toBe(length);
    });

    it('«Tutte le mod» toglie il parametro dall’indirizzo', async () => {
      const page = await open('/log?mod=FS25_Alfa');
      const router = TestBed.inject(Router);

      await choose(page, 'log-mod', '');
      await vi.waitFor(() => expect(router.url).toBe('/log'));
      await harness.fixture.whenStable();

      expect(modNames(page)).toHaveLength(3);
    });

    it('«Log» nella sidebar (/log senza parametro) azzera il filtro per mod', async () => {
      const page = await open('/log?mod=FS25_Alfa');

      await harness.navigateByUrl('/log');
      await harness.fixture.whenStable();

      expect(modNames(page)).toHaveLength(3);
      expect(select(page, 'log-mod').value).toBe('');
    });

    it('un nuovo link con un’altra mod cambia il filtro senza ricreare la pagina', async () => {
      const page = await open('/log?mod=FS25_Alfa');

      await harness.navigateByUrl('/log?mod=FS25_Crai2');
      await harness.fixture.whenStable();

      expect(modNames(page)).toEqual(['FS25_Crai2']);
    });

    it('«Azzera i filtri» toglie anche il parametro dall’indirizzo', async () => {
      const page = await open('/log?mod=FS25_Alfa');
      const router = TestBed.inject(Router);

      page.querySelector<HTMLButtonElement>('.reset')?.click();
      await vi.waitFor(() => expect(router.url).toBe('/log'));
      await harness.fixture.whenStable();

      expect(modNames(page)).toHaveLength(3);
    });
  });
});
