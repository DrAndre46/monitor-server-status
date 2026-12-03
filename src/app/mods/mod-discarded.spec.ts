import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import type { LogAnalysis } from '../../../shared/api-types';
import { group, report, sampleAnalysis } from '../core/analysis.testing';
import { ModDiscarded } from './mod-discarded';

type ReportOverrides = NonNullable<Parameters<typeof report>[2]>;

const discarded = (name: string, overrides: ReportOverrides = {}): ReturnType<typeof report> =>
  report(
    name,
    { alto: 1 },
    {
      status: 'scartata',
      discardReason: 'Mod senza titolo: non caricata',
      inSavegame: false,
      ...overrides,
    },
  );

const notLoaded = (name: string, overrides: ReportOverrides = {}): ReturnType<typeof report> =>
  report(name, {}, { status: 'non-caricata', inSavegame: false, ...overrides });

function analysisOf(
  reports: ReturnType<typeof report>[],
  overrides: Partial<LogAnalysis> = {},
): LogAnalysis {
  return sampleAnalysis({
    mods: { presentCount: 9, addedCount: 5, dlcCount: 0, reports },
    ...overrides,
  });
}

async function render(analysis: LogAnalysis): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(ModDiscarded);
  fixture.componentRef.setInput('analysis', analysis);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

const text = (element: Element | null | undefined): string =>
  element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

const notLoadedGroup = (page: HTMLElement): HTMLDetailsElement | null =>
  page.querySelector<HTMLDetailsElement>('details.group');

describe('ModDiscarded (R-32)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  it('divide le scartate, con il motivo, dalle non caricate', async () => {
    const page = await render(
      analysisOf([
        discarded('FS25_Scartata', { version: '1.2.0.0' }),
        notLoaded('FS25_NonCaricata'),
      ]),
    );

    expect(text(page.querySelector('.count'))).toBe('1 scartata · 1 non caricata');
    const scartate = page.querySelector('section[aria-labelledby="discarded-heading"]');
    expect(text(scartate?.querySelector('.name'))).toBe('FS25_Scartata');
    expect(text(scartate?.querySelector('.sub'))).toBe('Versione 1.2.0.0');
    expect(text(scartate?.querySelector('.reason'))).toBe('Motivo: Mod senza titolo: non caricata');
    // La non caricata non ha un motivo e sta nell'altro gruppo
    expect(text(scartate)).not.toContain('FS25_NonCaricata');
    expect(text(notLoadedGroup(page))).toContain('FS25_NonCaricata');
  });

  it('porta al Log solo per le mod che hanno messaggi', async () => {
    const page = await render(
      analysisOf([discarded('FS25_Scartata'), notLoaded('FS25_Silenziosa')], {
        groups: [
          group({ attribution: { mod: 'FS25_Scartata', certainty: 'certa', method: 'percorso' } }),
        ],
      }),
    );

    const links = Array.from(page.querySelectorAll('a.link'));
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/log?mod=FS25_Scartata']);
    expect(links[0]?.getAttribute('aria-label')).toBe('Messaggi nel Log di FS25_Scartata');
  });

  it('presenta le non caricate come normali: gruppo chiuso e nessun avviso', async () => {
    const page = await render(analysisOf([notLoaded('FS25_A'), notLoaded('FS25_B')]));

    const details = notLoadedGroup(page);
    expect(details?.open).toBe(false);
    expect(text(details?.querySelector('summary'))).toBe('Elenco delle mod non caricate 2');
    expect(text(details?.querySelector('.hint'))).toContain('è normale, non è un problema');
    expect(page.querySelector('.note')).toBeNull();
  });

  it('segnala come anomalia la mod nel salvataggio che il server non ha aggiunto, e apre il gruppo', async () => {
    const page = await render(
      analysisOf([
        notLoaded('FS25_A'),
        notLoaded('FS25_B', { inSavegame: true }),
        notLoaded('FS25_C', { inSavegame: true }),
      ]),
    );

    expect(text(page.querySelector('.note'))).toBe(
      '2 mod sono nel salvataggio ma il server non le ha aggiunte: il salvataggio le richiede, il server non le usa.',
    );
    expect(notLoadedGroup(page)?.open).toBe(true);
    // Le anomalie sono le prime della lista, con il loro badge
    const items = Array.from(page.querySelectorAll('details .item'));
    expect(items.map((item) => text(item.querySelector('.name')))).toEqual([
      'FS25_B',
      'FS25_C',
      'FS25_A',
    ]);
    expect(text(items[0]?.querySelector('.badge'))).toBe('Nel salvataggio');
    expect(items[2]?.querySelector('.badge')).toBeNull();
  });

  it('con una sola mod nel salvataggio parla al singolare', async () => {
    const page = await render(analysisOf([notLoaded('FS25_B', { inSavegame: true })]));

    expect(text(page.querySelector('.note'))).toBe(
      '1 mod è nel salvataggio ma il server non l’ha aggiunta: il salvataggio la richiede, il server non la usa.',
    );
  });

  it('segnala anche una scartata che il salvataggio ha', async () => {
    const page = await render(analysisOf([discarded('FS25_Scartata', { inSavegame: true })]));

    expect(text(page.querySelector('.note'))).toContain('1 mod è nel salvataggio');
    expect(text(page.querySelector('.item .badge'))).toBe('Nel salvataggio');
  });

  it('con il salvataggio non letto lo dice chiaramente e non segnala anomalie', async () => {
    const page = await render(
      analysisOf(
        [
          discarded('FS25_Scartata', { inSavegame: null }),
          notLoaded('FS25_B', { inSavegame: null }),
        ],
        {
          savegameRead: false,
        },
      ),
    );

    const note = text(page.querySelector('.note'));
    expect(note).toContain('Il salvataggio non è stato letto in questa analisi');
    expect(note).toContain('Non è un errore del sito');
    expect(note).not.toContain('nel salvataggio ma il server');
    expect(page.querySelectorAll('.note')).toHaveLength(1);
    expect(page.querySelector('.item .badge')).toBeNull();
    expect(page.querySelector('[role="alert"]')).toBeNull();
    // L'elenco c'è lo stesso: del salvataggio non si sa nulla, delle mod sì
    expect(page.querySelectorAll('.item')).toHaveLength(2);
  });

  it('senza mod non aggiunte lo dice per ogni gruppo', async () => {
    const page = await render(analysisOf([report('FS25_Attiva', { alto: 1 })]));

    const empties = Array.from(page.querySelectorAll('.empty')).map((e) => text(e));
    expect(empties).toEqual(['Nessuna mod scartata.', 'Nessuna mod non caricata.']);
    expect(text(page.querySelector('.count'))).toBe('0 scartate · 0 non caricate');
    expect(notLoadedGroup(page)).toBeNull();
  });
});

describe('ModDiscarded · ricerca (D-99)', () => {
  const ANALYSIS = analysisOf([
    discarded('FS25_SenzaTitolo'),
    notLoaded('FS25_Aratro', { title: 'Aratro Verde' }),
    notLoaded('FS25_Rimorchio'),
  ]);

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  async function search(page: HTMLElement, value: string): Promise<void> {
    const input = page.querySelector<HTMLInputElement>('input[type="search"]');
    if (input === null) throw new Error('campo di ricerca mancante');
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await TestBed.inject(ApplicationRef).whenStable();
  }

  const names = (page: HTMLElement): string[] =>
    Array.from(page.querySelectorAll('.item .name')).map((n) => text(n));
  const total = (page: HTMLElement): string => text(page.querySelector('header [role="status"]'));

  it('cerca nei due gruppi e apre quello chiuso, così il risultato si vede', async () => {
    const page = await render(ANALYSIS);
    expect(notLoadedGroup(page)?.open).toBe(false);

    await search(page, 'verde');

    expect(names(page)).toEqual(['FS25_Aratro']);
    expect(notLoadedGroup(page)?.open).toBe(true);
    expect(total(page)).toBe('0 scartate · 1 non caricata');
    expect(text(page.querySelector('.empty'))).toBe('Nessuna mod trovata.');
  });

  it('svuotata la ricerca torna tutto com’era', async () => {
    const page = await render(ANALYSIS);
    await search(page, 'verde');
    await search(page, '');

    expect(names(page)).toHaveLength(3);
    expect(notLoadedGroup(page)?.open).toBe(false);
    expect(total(page)).toBe('1 scartata · 2 non caricate');
  });

  it('senza mod non aggiunte non mostra la ricerca', async () => {
    const page = await render(analysisOf([]));

    expect(page.querySelector('input')).toBeNull();
  });
});
