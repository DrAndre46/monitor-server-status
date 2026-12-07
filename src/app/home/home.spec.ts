import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogAnalysis, ServerState, StatusResponse } from '../../../shared/api-types';
import { AnalysisStore } from '../core/analysis-store';
import { sampleAnalysis } from '../core/analysis.testing';
import { fakeCommandStore, provideFakeCommandStore } from '../core/command-store.testing';
import { StatusStore } from '../core/status-store';
import { provideFakeCharts } from '../shared/chart-canvas.testing';
import { Home } from './home';

const SERVER = { name: 'Partita di prova', mapName: 'Illschwang', version: '1.0', slotsTotal: 8 };

// Stato finto come lo manderebbe /api/status; ogni test cambia solo ciò che gli serve
function status(state: ServerState, overrides: Partial<StatusResponse> = {}): StatusResponse {
  return {
    state,
    checkedAt: new Date(2026, 10, 4, 21, 22).toISOString(),
    server: null,
    players: [],
    activeModCount: null,
    ping: null,
    startup: null,
    runningSince: null,
    notes: [],
    commandsEnabled: false,
    ...overrides,
  };
}

// StatusStore e AnalysisStore finti: la Home e il suo pannello leggono solo questi signals, quindi nessuna
// richiesta HTTP
const current = signal<StatusResponse | null>(null);
const stale = signal(false);
const analysis = signal<LogAnalysis | null>(null);
const analysisStore = {
  analysis,
  error: signal<string | null>(null),
  loading: signal(false),
  cooldownSec: signal(0),
  analyze: vi.fn(),
};

// Orario locale del computer di prova, così il risultato non dipende dal fuso
const at = (hours: number, minutes: number): string =>
  new Date(2026, 10, 12, hours, minutes).toISOString();

async function render(
  value: StatusResponse | null,
  found: LogAnalysis | null = null,
): Promise<HTMLElement> {
  current.set(value);
  analysis.set(found);
  const fixture = TestBed.createComponent(Home);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

function text(element: Element | null | undefined): string {
  return element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

// [etichetta, valore, riga di supporto] di ogni indicatore della riga, nell'ordine
function kpis(element: HTMLElement): string[][] {
  return Array.from(element.querySelectorAll('.kpis .kpi')).map((card) => [
    text(card.querySelector('h2')),
    text(card.querySelector('.value')),
    text(card.querySelector('.support')),
  ]);
}

describe('Home', () => {
  beforeEach(() => {
    stale.set(false);
    analysisStore.analyze.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideFakeCharts().providers,
        { provide: StatusStore, useValue: { status: current, isStale: stale } },
        { provide: AnalysisStore, useValue: analysisStore },
        provideFakeCommandStore(fakeCommandStore()),
      ],
    });
  });

  it('in gioco mostra i 5 indicatori con i dati dello stato', async () => {
    const element = await render(
      status('IN_GIOCO', {
        server: { ...SERVER, slotsUsed: 5 },
        activeModCount: 1001,
        ping: { ms: 23, method: 'tcp' },
      }),
    );

    expect(kpis(element)).toEqual([
      // In gioco nessuna riga di supporto: l'ora di accensione in M1 non c'è (D-67)
      ['Stato', 'In gioco', ''],
      ['Giocatori', '5 / 8', 'slot occupati'],
      ['Ping', '23 ms TCP', 'dal server del sito'],
      ['Mod attive', '1001', 'nel salvataggio'],
      ['Errori nel log', '0', 'Nessuna analisi: usa Analizza log'],
    ]);
    expect(element.querySelector('app-startup-panel')).toBeNull();
    expect(text(element.querySelector('app-server-summary h2'))).toBe('Mappa');
    expect(text(element.querySelector('app-server-summary dd'))).toBe('Partita di prova');
  });

  it('senza analisi il pannello Ultimo log invita a usare «Analizza log» (D-69)', async () => {
    const element = await render(status('IN_GIOCO', { server: { ...SERVER, slotsUsed: 5 } }));

    const panel = element.querySelector('app-log-summary-panel');
    expect(text(panel?.querySelector('h2'))).toBe('Ultimo log');
    expect(text(panel?.querySelector('.empty'))).toBe('Nessuna analisi: usa «Analizza log».');
    expect(panel?.querySelector('app-chart-canvas')).toBeNull();
  });

  it('con un’analisi «Errori nel log» mostra i messaggi ad alto impatto e l’ora dell’analisi', async () => {
    const element = await render(
      status('IN_GIOCO', { server: { ...SERVER, slotsUsed: 5 } }),
      sampleAnalysis({
        analyzedAt: at(21, 8),
        totals: { alto: 212, medio: 148, basso: 390, unclassified: 12 },
      }),
    );

    expect(kpis(element)[4]).toEqual(['Errori nel log', '212', 'Analizzato alle 21:08']);
    expect(element.querySelector('app-log-summary-panel app-chart-canvas')).not.toBeNull();
  });

  it('con un’analisi a zero messaggi alti l’indicatore dice 0, non «—»', async () => {
    const element = await render(
      status('IN_GIOCO', { server: { ...SERVER, slotsUsed: 5 } }),
      sampleAnalysis({ totals: { alto: 0, medio: 3, basso: 4, unclassified: 0 } }),
    );

    expect(kpis(element)[4]?.[1]).toBe('0');
  });

  it('la riga dei pannelli ha Ultimo log a sinistra e la Mappa a destra (D-67, D-69)', async () => {
    const element = await render(status('IN_GIOCO', { server: { ...SERVER, slotsUsed: 5 } }));

    const panels = Array.from(element.querySelectorAll('.panels > *')).map((panel) =>
      panel.tagName.toLowerCase(),
    );
    expect(panels).toEqual(['app-log-summary-panel', 'app-server-summary']);
  });

  describe('«Acceso alle» dello Stato (D-82)', () => {
    const inPlay = { server: { ...SERVER, slotsUsed: 5 } };
    const analyzed = sampleAnalysis({
      analyzedAt: at(21, 8),
      session: { startedAt: at(12, 44), enteredGameplayAt: null, lastSaveAt: null },
    });

    it('in gioco, senza l’ora dall’API, viene dall’analisi e dice da quale', async () => {
      const element = await render(status('IN_GIOCO', inPlay), analyzed);

      expect(kpis(element)[0]?.[2]).toBe('Acceso alle 12:44 · da analisi delle 21:08');
    });

    it('senza analisi la riga resta vuota', async () => {
      const element = await render(status('IN_GIOCO', inPlay), null);

      expect(kpis(element)[0]?.[2]).toBe('');
    });

    it('se l’analisi non ha l’ora di avvio la riga resta vuota', async () => {
      const element = await render(
        status('IN_GIOCO', inPlay),
        sampleAnalysis({ session: { startedAt: null, enteredGameplayAt: null, lastSaveAt: null } }),
      );

      expect(kpis(element)[0]?.[2]).toBe('');
    });

    it('se l’API dà l’ora di avvio vale quella, senza dicitura', async () => {
      const element = await render(
        status('IN_GIOCO', { ...inPlay, runningSince: at(8, 23) }),
        analyzed,
      );

      expect(kpis(element)[0]?.[2]).toBe('Acceso alle 08:23');
    });

    it('a partita ferma o server irraggiungibile l’avvio di un’analisi vecchia non si mostra', async () => {
      const stopped = await render(status('FERMA'), analyzed);
      expect(kpis(stopped)[0]?.[2]).toBe('Il server risponde, ma la partita non è avviata');
    });
  });

  it('non mostra l’elenco dei giocatori: nella griglia ci sono solo Ultimo log e Mappa (D-67)', async () => {
    const element = await render(
      status('IN_GIOCO', {
        server: { ...SERVER, slotsUsed: 2 },
        players: [
          { name: 'Giocatore1', isAdmin: true, connectedMinutes: 59, vehicle: null },
          { name: 'Giocatore2', isAdmin: false, connectedMinutes: 43, vehicle: null },
        ],
      }),
    );

    const panels = Array.from(element.querySelectorAll('.panels > *')).map((panel) =>
      panel.tagName.toLowerCase(),
    );
    expect(panels).toEqual(['app-log-summary-panel', 'app-server-summary']);
    expect(element.querySelector('app-player-list')).toBeNull();
    expect(element.querySelector('.player')).toBeNull();
    expect(text(element)).not.toContain('Giocatore1');
    expect(text(element)).not.toContain('Giocatori online');
  });

  it('senza giocatori lo dice nell’indicatore Giocatori', async () => {
    const element = await render(status('IN_ATTESA', { server: { ...SERVER, slotsUsed: 0 } }));

    expect(kpis(element)[1]).toEqual(['Giocatori', '0 / 8', 'Nessun giocatore connesso']);
  });

  it('senza partita gli indicatori della partita mostrano «—»', async () => {
    const element = await render(status('FERMA', { ping: { ms: 41, method: 'feed' } }));

    expect(kpis(element).slice(1, 4)).toEqual([
      ['Giocatori', '—', 'Nessuna partita attiva'],
      ['Ping', '41 ms feed', 'dal server del sito'],
      ['Mod attive', '—', 'nel salvataggio'],
    ]);
    expect(text(element.querySelector('app-server-summary .empty'))).toBe('Nessuna partita attiva');
  });

  it('prima del primo dato i valori del server sono «—» e gli errori del log 0 (D-97)', async () => {
    const element = await render(null);

    expect(kpis(element).map(([, value]) => value)).toEqual(['—', '—', '—', '—', '0']);
    expect(kpis(element)[0]?.[2]).toBe('In aggiornamento…');
  });

  it('in avvio mostra lo StartupPanel sotto la riga degli indicatori (dati di prova, D-57)', async () => {
    const startup = {
      startedAt: new Date(2026, 10, 4, 21, 0).toISOString(),
      phase: 'MAPPA' as const,
      percent: 45,
      elapsedSec: 130,
    };
    const element = await render(status('IN_AVVIO', { startup }));

    const panel = element.querySelector('app-startup-panel');
    expect(panel).not.toBeNull();
    expect(element.querySelector('.kpis')?.nextElementSibling).toBe(panel);
    expect(panel?.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('45');
  });

  it('lo StartupPanel non compare negli altri stati, nemmeno con un avanzamento', async () => {
    const startup = { startedAt: '', phase: 'RETE' as const, percent: 15, elapsedSec: 90 };
    const element = await render(status('FERMA', { startup }));

    expect(element.querySelector('app-startup-panel')).toBeNull();
  });
});
