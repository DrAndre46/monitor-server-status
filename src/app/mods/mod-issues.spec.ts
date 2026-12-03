import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import type { LogAnalysis } from '../../../shared/api-types';
import { report, sampleAnalysis } from '../core/analysis.testing';
import { ModIssues } from './mod-issues';

// Dati finti, in ordine sparso: la lista li deve ordinare lei (R-31)
function analysisOf(...reports: ReturnType<typeof report>[]): LogAnalysis {
  return sampleAnalysis({ mods: { presentCount: 9, addedCount: 9, dlcCount: 0, reports } });
}

async function render(analysis: LogAnalysis): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(ModIssues);
  fixture.componentRef.setInput('analysis', analysis);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

const text = (element: Element | null | undefined): string =>
  element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('ModIssues (R-31, D-10)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  it('elenca le mod per impatto e poi per numero di messaggi', async () => {
    const page = await render(
      analysisOf(
        report('FS25_Basso', { basso: 40 }),
        report('FS25_Alto', { alto: 2, basso: 1 }),
        report('FS25_Medio', { medio: 6 }),
        report('FS25_AltoPiu', { alto: 5 }),
      ),
    );

    expect(Array.from(page.querySelectorAll('.name')).map((n) => text(n))).toEqual([
      'FS25_AltoPiu',
      'FS25_Alto',
      'FS25_Medio',
      'FS25_Basso',
    ]);
    expect(text(page.querySelector('.count'))).toBe('4 mod');
  });

  it('mostra anche le mod con soli avvisi a basso impatto (D-10)', async () => {
    const page = await render(analysisOf(report('FS25_Basso', { basso: 3 })));

    const item = page.querySelector('.item');
    expect(text(item)).toContain('FS25_Basso');
    expect(text(item?.querySelector('.chips'))).toBe('Basso 3');
  });

  it('dà il conteggio per impatto con l’etichetta, non solo il colore (P-08)', async () => {
    const page = await render(analysisOf(report('FS25_Crai2', { alto: 60, medio: 40, basso: 18 })));

    expect(text(page.querySelector('.chips'))).toBe('Alto 60 Medio 40 Basso 18');
    const dots = page.querySelectorAll<HTMLElement>('.chips .badge');
    // Il colore arriva da una variabile CSS, mai scritto a mano (§9.5)
    expect(dots[0]?.style.getPropertyValue('--impact-color')).toBe('var(--impact-high)');
    expect(dots[2]?.style.getPropertyValue('--impact-color')).toBe('var(--impact-low)');
  });

  it('porta al Log già filtrato su quella mod, con il nome nell’etichetta', async () => {
    const page = await render(analysisOf(report('FS25_Crai2', { alto: 1 })));

    const link = page.querySelector('a.link');
    expect(link?.getAttribute('href')).toBe('/log?mod=FS25_Crai2');
    expect(link?.getAttribute('aria-label')).toBe('Messaggi nel Log di FS25_Crai2');
    expect(text(link)).toBe('Messaggi nel Log');
  });

  it('un nome tecnico con caratteri speciali finisce nell’indirizzo codificato', async () => {
    const page = await render(analysisOf(report('FS25_A&B C', { alto: 1 })));

    expect(page.querySelector('a.link')?.getAttribute('href')).toBe('/log?mod=FS25_A%26B%20C');
  });

  it('segna le scartate e le non caricate che hanno messaggi, e il titolo se c’è', async () => {
    const page = await render(
      analysisOf(
        report('FS25_Scartata', { alto: 1 }, { status: 'scartata' }),
        report('FS25_NonCaricata', { medio: 1 }, { status: 'non-caricata' }),
        report('FS25_Attiva', { basso: 1 }, { title: 'Una mod attiva' }),
      ),
    );

    const items = Array.from(page.querySelectorAll('.item'));
    expect(text(items[0])).toContain('Scartata');
    expect(text(items[1])).toContain('Non caricata');
    expect(text(items[2])).toContain('Una mod attiva');
    expect(items[2]?.querySelector('.main .badge')).toBeNull();
  });

  it('non elenca le mod senza messaggi', async () => {
    const page = await render(
      analysisOf(report('FS25_Pulita'), report('FS25_NC', {}, { status: 'non-caricata' })),
    );

    expect(page.querySelector('.item')).toBeNull();
    expect(text(page.querySelector('.empty'))).toBe(
      'Nessuna mod con errori o avvisi nell’ultimo log.',
    );
    expect(text(page.querySelector('.count'))).toBe('0 mod');
  });
});

describe('ModIssues · ricerca e filtro «Impatto» (D-99)', () => {
  const ANALYSIS = analysisOf(
    report('FS25_Trattore', { alto: 2, basso: 1 }, { title: 'Città Rossa' }),
    report('FS25_Rimorchio', { medio: 4 }),
    report('FS25_Aratro', { basso: 1 }),
  );

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  const names = (page: HTMLElement): string[] =>
    Array.from(page.querySelectorAll('.name')).map((n) => text(n));
  const chips = (page: HTMLElement): string[] =>
    Array.from(page.querySelectorAll('.option')).map((o) => text(o));
  const total = (page: HTMLElement): string => text(page.querySelector('header [role="status"]'));

  async function search(page: HTMLElement, value: string): Promise<void> {
    const input = page.querySelector<HTMLInputElement>('input[type="search"]');
    if (input === null) throw new Error('campo di ricerca mancante');
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await TestBed.inject(ApplicationRef).whenStable();
  }

  async function pick(page: HTMLElement, value: string): Promise<void> {
    page.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)?.click();
    await TestBed.inject(ApplicationRef).whenStable();
  }

  it('parte completo, con i numeri per impatto (D-10)', async () => {
    const page = await render(ANALYSIS);

    expect(names(page)).toHaveLength(3);
    expect(chips(page)).toEqual(['Tutte 3', 'Alto 1', 'Medio 1', 'Basso 2']);
    expect(total(page)).toBe('3 mod');
    expect(page.querySelector<HTMLInputElement>('input[type="search"]')?.placeholder).toBe(
      'Cerca per titolo o nome tecnico',
    );
  });

  it('la ricerca restringe elenco e numeri', async () => {
    const page = await render(ANALYSIS);
    await search(page, 'citta');

    expect(names(page)).toEqual(['FS25_Trattore']);
    expect(chips(page)).toEqual(['Tutte 1', 'Alto 1', 'Medio 0', 'Basso 1']);
    expect(total(page)).toBe('1 di 3 mod');
  });

  it('il filtro per impatto restringe l’elenco senza azzerare gli altri numeri', async () => {
    const page = await render(ANALYSIS);
    await pick(page, 'basso');

    expect(names(page)).toEqual(['FS25_Trattore', 'FS25_Aratro']);
    expect(chips(page)).toEqual(['Tutte 3', 'Alto 1', 'Medio 1', 'Basso 2']);
    expect(total(page)).toBe('2 di 3 mod');
  });

  it('se niente corrisponde lo dice, e ricerca e filtri restano per tornare indietro', async () => {
    const page = await render(ANALYSIS);
    await search(page, 'inesistente');

    expect(text(page.querySelector('.empty'))).toBe('Nessuna mod trovata.');
    expect(page.querySelector('input[type="search"]')).not.toBeNull();
    expect(chips(page)).toEqual(['Tutte 0', 'Alto 0', 'Medio 0', 'Basso 0']);
  });

  it('senza mod con messaggi non mostra ricerca né filtri', async () => {
    const page = await render(analysisOf(report('FS25_Pulita')));

    expect(page.querySelector('input')).toBeNull();
    expect(page.querySelector('.option')).toBeNull();
  });
});
