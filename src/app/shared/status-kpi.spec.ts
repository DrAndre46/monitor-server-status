import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { ServerState, StatusResponse } from '../../../shared/api-types';
import { StatusKpi, type StartFromAnalysis } from './status-kpi';

const SERVER = { name: 'Partita', mapName: 'Illschwang', version: '1.0', slotsTotal: 8 };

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

async function render(
  value: StatusResponse | null,
  stale = false,
  startFromAnalysis: StartFromAnalysis | null = null,
): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(StatusKpi);
  fixture.componentRef.setInput('status', value);
  fixture.componentRef.setInput('stale', stale);
  fixture.componentRef.setInput('startFromAnalysis', startFromAnalysis);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

function text(element: Element | null): string {
  return element?.textContent?.trim() ?? '';
}

// I 5 stati come li descrive 02-design.md §9.4, con la riga di supporto di D-57 e D-67 (in attesa: la nota della pausa)
const CASES: [ServerState, Partial<StatusResponse>, string, string, string, string][] = [
  [
    'IN_GIOCO',
    { server: { ...SERVER, slotsUsed: 5 } },
    'In gioco',
    'play',
    '--status-playing',
    // Nessuna riga di supporto in M1: i giocatori sono nell'indicatore «Giocatori» (D-67)
    '',
  ],
  [
    'IN_ATTESA',
    { server: { ...SERVER, slotsUsed: 0 }, notes: ['Tempo di gioco in pausa: nessun giocatore'] },
    'In attesa di giocatori',
    'pause',
    '--status-waiting',
    'Tempo di gioco in pausa: nessun giocatore',
  ],
  ['IN_AVVIO', {}, 'In avvio', 'sync', '--status-starting', 'Il server si sta avviando'],
  [
    'FERMA',
    {},
    'Partita ferma',
    'stop',
    '--status-stopped',
    'Il server risponde, ma la partita non è avviata',
  ],
  [
    'IRRAGGIUNGIBILE',
    {},
    'Irraggiungibile',
    'antenna-off',
    '--status-unreachable',
    'Il server non risponde',
  ],
];

describe('StatusKpi', () => {
  it.each(CASES)(
    '%s ha etichetta, icona, colore e riga di supporto',
    async (state, overrides, label, icon, color, support) => {
      const element = await render(status(state, overrides));

      expect(text(element.querySelector('.state'))).toBe(label);
      expect(element.querySelector(`svg[data-icon="${icon}"]`)).not.toBeNull();
      // Il colore passa dal token dello stato, che colora bordo, icona e punto (§9.4, §9.5)
      expect(element.style.getPropertyValue('--kpi-accent')).toBe(`var(${color})`);
      expect(element.querySelector('.dot')?.getAttribute('aria-hidden')).toBe('true');
      expect(element.getAttribute('data-state')).toBe(state);
      expect(text(element.querySelector('.support'))).toBe(support);
    },
  );

  it('i 5 stati hanno etichette, icone e colori tutti diversi', async () => {
    const seen = { labels: new Set<string>(), icons: new Set<string>(), colors: new Set<string>() };
    for (const [state, overrides] of CASES) {
      const element = await render(status(state, overrides));
      seen.labels.add(text(element.querySelector('.state')));
      seen.icons.add(element.querySelector('svg')?.getAttribute('data-icon') ?? '');
      seen.colors.add(element.style.getPropertyValue('--kpi-accent'));
    }
    expect([seen.labels.size, seen.icons.size, seen.colors.size]).toEqual([5, 5, 5]);
  });

  describe('in gioco la riga di supporto dice solo l’ora di accensione (D-67)', () => {
    const playing = { server: { ...SERVER, slotsUsed: 5 } };

    it('senza runningSince non c’è nessuna riga, e non compaiono i giocatori', async () => {
      const element = await render(status('IN_GIOCO', playing));

      expect(element.querySelector('.support')).toBeNull();
      expect(text(element)).not.toContain('giocator');
    });

    it('con runningSince dice solo «Acceso alle HH:mm»', async () => {
      const runningSince = new Date(2026, 10, 4, 20, 5).toISOString();
      const element = await render(status('IN_GIOCO', { ...playing, runningSince }));

      expect(text(element.querySelector('.support'))).toBe('Acceso alle 20:05');
    });
  });

  it('la nota dell’API ha la precedenza sul testo dello stato', async () => {
    const notes = ["La macchina risponde, l'interfaccia web no"];
    const element = await render(status('IRRAGGIUNGIBILE', { notes }));

    expect(text(element.querySelector('.support'))).toBe(notes[0]);
  });

  it('aggiunge l’ora di accensione quando è nota (R-11)', async () => {
    const runningSince = new Date(2026, 10, 4, 20, 5).toISOString();
    const element = await render(status('FERMA', { runningSince }));

    expect(text(element.querySelector('.support'))).toBe(
      'Il server risponde, ma la partita non è avviata · Acceso alle 20:05',
    );
  });

  // jsdom non calcola il layout: si controlla la regola che tiene la card alta quanto la riga (vista in browser)
  it('la KpiCard interna riempie l’altezza dell’host, come le altre card della riga', async () => {
    const element = await render(status('FERMA'));
    const card = element.querySelector('app-kpi-card');

    expect(card).not.toBeNull();
    expect(getComputedStyle(card as Element).height).toBe('100%');
  });

  it('prima del primo dato mostra «—», senza icona né colore', async () => {
    const element = await render(null);

    expect(text(element.querySelector('.value'))).toBe('—');
    expect(element.querySelector('svg')).toBeNull();
    expect(element.style.getPropertyValue('--kpi-accent')).toBe('');
    expect(text(element.querySelector('.support'))).toBe('In aggiornamento…');
  });

  it('se la prima richiesta fallisce dice «Nessun dato disponibile»', async () => {
    const element = await render(null, true);

    expect(text(element.querySelector('.support'))).toBe('Nessun dato disponibile');
  });
});

// «Acceso alle» dall'analisi del log (R-11, D-82): orari locali del computer di prova
describe('StatusKpi, avvio dall’analisi del log', () => {
  const fromAnalysis: StartFromAnalysis = {
    startedAt: new Date(2026, 10, 12, 12, 44).toISOString(),
    analyzedAt: new Date(2026, 10, 12, 21, 8).toISOString(),
  };
  const support = (element: HTMLElement): string => text(element.querySelector('.support'));

  it.each<[ServerState, string]>([
    ['IN_GIOCO', 'Acceso alle 12:44 · da analisi delle 21:08'],
    [
      'IN_ATTESA',
      'Tempo di gioco in pausa: nessun giocatore · Acceso alle 12:44 · da analisi delle 21:08',
    ],
  ])('a server acceso (%s) mostra l’avvio con l’ora dell’analisi', async (state, expected) => {
    const notes = state === 'IN_ATTESA' ? ['Tempo di gioco in pausa: nessun giocatore'] : [];
    const element = await render(status(state, { notes }), false, fromAnalysis);

    expect(support(element)).toBe(expected);
  });

  it.each<ServerState>(['IN_AVVIO', 'FERMA', 'IRRAGGIUNGIBILE'])(
    'con lo stato %s non mostra l’avvio di un’analisi che può essere vecchia',
    async (state) => {
      const element = await render(status(state), false, fromAnalysis);

      expect(support(element)).not.toContain('Acceso alle');
    },
  );

  it('l’ora che dà l’API vale più di quella dell’analisi, senza dicitura', async () => {
    const element = await render(
      status('IN_GIOCO', { runningSince: new Date(2026, 10, 12, 8, 23).toISOString() }),
      false,
      fromAnalysis,
    );

    expect(support(element)).toBe('Acceso alle 08:23');
  });

  it('senza analisi la riga di supporto resta com’era', async () => {
    const element = await render(status('IN_GIOCO'), false, null);

    expect(support(element)).toBe('');
  });
});
