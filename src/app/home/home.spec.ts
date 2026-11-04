import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ServerState, StatusResponse } from '../../../shared/api-types';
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
    ...overrides,
  };
}

// StatusStore finto: la Home legge solo questi due signals, quindi nessuna richiesta HTTP
const current = signal<StatusResponse | null>(null);
const stale = signal(false);

async function render(value: StatusResponse | null): Promise<HTMLElement> {
  current.set(value);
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
    TestBed.configureTestingModule({
      providers: [
        { provide: StatusStore, useValue: { status: current, isStale: stale } },
        // L'anello degli slot del pannello Partita: jsdom non ha un canvas vero
        ...provideFakeCharts().providers,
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
      ['Stato', 'In gioco', '5 giocatori connessi su 8'],
      ['Giocatori', '5 / 8', 'slot occupati'],
      ['Ping', '23 ms TCP', 'dal server del sito'],
      ['Mod attive', '1001', 'nel salvataggio'],
      ['Errori nel log', '—', 'Nessuna analisi del log'],
    ]);
    expect(element.querySelector('app-startup-panel')).toBeNull();
    expect(text(element.querySelector('app-server-summary dd'))).toBe('Partita di prova');
  });

  it('il pannello Giocatori online sta nella griglia, prima di Partita', async () => {
    const element = await render(
      status('IN_GIOCO', {
        server: { ...SERVER, slotsUsed: 2 },
        players: [
          { name: 'Giocatore1', isAdmin: true, connectedMinutes: 59 },
          { name: 'Giocatore2', isAdmin: false, connectedMinutes: 43 },
        ],
      }),
    );

    const panels = Array.from(element.querySelectorAll('.panels > *')).map((panel) =>
      panel.tagName.toLowerCase(),
    );
    expect(panels).toEqual(['app-player-list', 'app-server-summary']);
    const rows = Array.from(element.querySelectorAll('app-player-list .player')).map((row) =>
      text(row),
    );
    expect(rows).toEqual(['Giocatore1 Admin connesso da 59 min', 'Giocatore2 connesso da 43 min']);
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

  it('prima del primo dato tutti i valori sono «—»', async () => {
    const element = await render(null);

    expect(kpis(element).map(([, value]) => value)).toEqual(['—', '—', '—', '—', '—']);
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
