import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import type { LogAnalysis } from '../../../shared/api-types';
import { conflict, group, sampleAnalysis } from '../core/analysis.testing';
import { ModConflicts } from './mod-conflicts';

async function render(analysis: LogAnalysis): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(ModConflicts);
  fixture.componentRef.setInput('analysis', analysis);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

const text = (element: Element | null | undefined): string =>
  element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('ModConflicts (R-33, D-09)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  it('presenta gli indizi come possibili, con tipo, affidabilità e spiegazione', async () => {
    const page = await render(
      sampleAnalysis({
        conflicts: [
          conflict({
            kind: 'FS22',
            mods: ['FS22_Vecchia'],
            confidence: 'media',
            detail: 'Il nome inizia con FS22_.',
          }),
        ],
      }),
    );

    expect(text(page.querySelector('h2'))).toBe('Possibili conflitti');
    expect(text(page.querySelector('.hint'))).toContain('indizi, non certezze');
    const item = page.querySelector('.item');
    expect(text(item?.querySelector('.name'))).toBe('Mod per FS22');
    expect(text(item?.querySelector('.badge'))).toBe('Affidabilità media');
    expect(text(item?.querySelector('.detail'))).toBe('Il nome inizia con FS22_.');
    expect(text(item?.querySelector('.mod-name'))).toBe('FS22_Vecchia');
    expect(text(page.querySelector('.count'))).toBe('1 indizio');
  });

  it('li ordina dal più al meno affidabile', async () => {
    const page = await render(
      sampleAnalysis({
        conflicts: [
          conflict({ kind: 'SPECIALIZZAZIONE_DOPPIA', mods: ['FS25_B'], confidence: 'bassa' }),
          conflict({ kind: 'FS22', mods: ['FS22_A'], confidence: 'media' }),
          conflict({ kind: 'DUPLICATO', mods: ['FS25_C', 'FS25_D'], confidence: 'alta' }),
        ],
      }),
    );

    const badges = Array.from(page.querySelectorAll('.item > .main .badge')).map((b) => text(b));
    expect(badges).toEqual(['Affidabilità alta', 'Affidabilità media', 'Affidabilità bassa']);
    expect(text(page.querySelector('.count'))).toBe('3 indizi');
  });

  it('dà il link al Log solo per le mod che hanno messaggi', async () => {
    const page = await render(
      sampleAnalysis({
        // Il gruppo di prova è attribuito a FS25_Crai2; FS25_Silenziosa non ha messaggi
        groups: [group()],
        conflicts: [conflict({ mods: ['FS25_Crai2', 'FS25_Silenziosa'] })],
      }),
    );

    const mods = Array.from(page.querySelectorAll('.mod'));
    expect(mods).toHaveLength(2);
    expect(mods[0]?.querySelector('a')?.getAttribute('href')).toBe('/log?mod=FS25_Crai2');
    expect(mods[1]?.querySelector('a')).toBeNull();
  });

  it('senza indizi e con il salvataggio letto dice che non ce ne sono', async () => {
    const page = await render(sampleAnalysis({ conflicts: [], savegameRead: true }));

    expect(text(page.querySelector('.empty'))).toBe('Nessun indizio di conflitto nell’ultimo log.');
    expect(page.querySelector('.note')).toBeNull();
    expect(text(page.querySelector('.count'))).toBe('0 indizi');
  });

  it('con il salvataggio non letto lo dice con un testo chiaro, che non è un errore del sito', async () => {
    const page = await render(sampleAnalysis({ conflicts: [], savegameRead: false }));

    const note = text(page.querySelector('.note'));
    expect(note).toContain('Il salvataggio non è stato letto in questa analisi');
    expect(note).toContain('«mod richiesta ma assente»');
    expect(note).toContain('«nel salvataggio ma non caricata»');
    expect(note).toContain('Non è un errore del sito');
    // Mai «nessun conflitto» come se il controllo fosse completo (P-09)
    expect(text(page.querySelector('.empty'))).toBe(
      'Nessun indizio trovato con quello che si è potuto leggere.',
    );
    // È un avviso, non un errore: nessun role="alert"
    expect(page.querySelector('[role="alert"]')).toBeNull();
  });

  it('con il salvataggio non letto mostra comunque gli altri indizi e l’avviso', async () => {
    const page = await render(
      sampleAnalysis({ savegameRead: false, conflicts: [conflict({ confidence: 'alta' })] }),
    );

    expect(page.querySelector('.note')).not.toBeNull();
    expect(page.querySelectorAll('.item')).toHaveLength(1);
    expect(page.querySelector('.empty')).toBeNull();
  });
});

describe('ModConflicts · ricerca (D-99)', () => {
  const ANALYSIS = sampleAnalysis({
    conflicts: [
      conflict({ kind: 'FS22', mods: ['FS22_Vecchia'], confidence: 'media' }),
      conflict({ mods: ['FS25_Crai2', 'FS25_Crai2_copia'] }),
    ],
  });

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

  const kinds = (page: HTMLElement): string[] =>
    Array.from(page.querySelectorAll('.item .name')).map((n) => text(n));
  const total = (page: HTMLElement): string => text(page.querySelector('header [role="status"]'));

  it('tiene gli indizi che riguardano la mod cercata e dice quanti sono', async () => {
    const page = await render(ANALYSIS);
    expect(total(page)).toBe('2 indizi');

    await search(page, 'vecchia');

    expect(kinds(page)).toEqual(['Mod per FS22']);
    expect(total(page)).toBe('1 di 2 indizi');
  });

  it('se niente corrisponde lo dice, senza affermare che non ci sono conflitti (P-09)', async () => {
    const page = await render(ANALYSIS);
    await search(page, 'inesistente');

    expect(text(page.querySelector('.empty'))).toBe('Nessun indizio trovato.');
    expect(page.querySelector('input[type="search"]')).not.toBeNull();
  });

  it('senza indizi non mostra la ricerca', async () => {
    const page = await render(sampleAnalysis({ conflicts: [] }));

    expect(page.querySelector('input')).toBeNull();
  });
});
