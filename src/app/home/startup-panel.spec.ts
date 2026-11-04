import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { StartupProgress } from '../../../shared/api-types';
import { StartupPanel } from './startup-panel';

// Dati di prova: l'API restituisce l'avanzamento vero solo da T-28 (D-57)
const LOADING_MAP: StartupProgress = {
  startedAt: new Date(2026, 10, 4, 21, 0).toISOString(),
  phase: 'MAPPA',
  percent: 45.4,
  elapsedSec: 130,
};

async function render(startup: StartupProgress): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(StartupPanel);
  fixture.componentRef.setInput('startup', startup);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

function details(element: HTMLElement): string {
  return element.querySelector('.details')?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

describe('StartupPanel', () => {
  it('mostra fase, percentuale, tempo trascorso e avvio tipico', async () => {
    const element = await render(LOADING_MAP);

    expect(element.querySelector('h2')?.textContent?.trim()).toBe('Avvio del server');
    expect(details(element)).toBe(
      'Caricamento della mappa · 45% · in avvio da 2 min 10 s · avvio tipico 3 min',
    );
  });

  it('ha una barra di avanzamento determinata, leggibile dagli screen reader', async () => {
    const bar = (await render(LOADING_MAP)).querySelector('[role="progressbar"]');

    expect(bar?.getAttribute('aria-valuenow')).toBe('45');
    expect(bar?.getAttribute('aria-valuemin')).toBe('0');
    expect(bar?.getAttribute('aria-valuemax')).toBe('100');
    expect(bar?.getAttribute('aria-valuetext')).toBe('Caricamento della mappa, 45%');
    expect((bar?.querySelector('.fill') as HTMLElement | null)?.style.width).toBe('45%');
  });

  it.each([
    ['PROCESSO', 5, 20, 'Avvio del processo · 5% · in avvio da 20 s'],
    ['RETE', 15, 90, 'Avvio della rete · 15% · in avvio da 1 min 30 s'],
    ['QUASI_PRONTO', 95, 180, 'Quasi pronto · 95% · in avvio da 3 min'],
  ] as const)('fase %s: %s%% dopo %s s', async (phase, percent, elapsedSec, expected) => {
    const element = await render({ ...LOADING_MAP, phase, percent, elapsedSec });

    expect(details(element)).toBe(`${expected} · avvio tipico 3 min`);
  });

  it('tiene la percentuale tra 0 e 100', async () => {
    const over = (await render({ ...LOADING_MAP, percent: 130 })).querySelector(
      '[role="progressbar"]',
    );
    const under = (await render({ ...LOADING_MAP, percent: -5 })).querySelector(
      '[role="progressbar"]',
    );

    expect(over?.getAttribute('aria-valuenow')).toBe('100');
    expect(under?.getAttribute('aria-valuenow')).toBe('0');
  });
});
