import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ServerState, StatusResponse } from '../../../shared/api-types';
import {
  fakeCommandStore,
  provideFakeCommandStore,
  type FakeCommandStore,
} from '../core/command-store.testing';
import type { LastSave } from './server-commands';
import { StatusKpi, type StartFromAnalysis } from './status-kpi';

// Le due schede dei comandi (pulsanti e dialogo) leggono il CommandStore della shell: qui ne serve uno finto
let commandStore: FakeCommandStore;

beforeEach(() => {
  commandStore = fakeCommandStore();
  TestBed.configureTestingModule({ providers: [provideFakeCommandStore(commandStore)] });
});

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
    commandsEnabled: false,
    ...overrides,
  };
}

async function render(
  value: StatusResponse | null,
  stale = false,
  startFromAnalysis: StartFromAnalysis | null = null,
  lastSave: LastSave | null = null,
): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(StatusKpi);
  fixture.componentRef.setInput('lastSave', lastSave);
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

describe('StatusKpi: animazioni di «In gioco» (F, K, D-94)', () => {
  it('con il server in gioco il pallino pulsa e entra il trattore, nascosto agli screen reader', async () => {
    const element = await render(status('IN_GIOCO'));

    expect(element.querySelector('.dot')?.classList.contains('live')).toBe(true);
    expect(element.querySelector('app-tractor')?.getAttribute('aria-hidden')).toBe('true');
  });

  it.each([
    ['in attesa', status('IN_ATTESA'), false],
    ['irraggiungibile', status('IRRAGGIUNGIBILE'), false],
    ['in gioco ma con un dato vecchio', status('IN_GIOCO'), true],
  ] as const)('%s: niente pulsazione né trattore', async (_label, value, stale) => {
    const element = await render(value, stale);

    expect(element.querySelector('.dot.live')).toBeNull();
    expect(element.querySelector('app-tractor')).toBeNull();
  });
});

describe('StatusKpi: dettagli a tutto schermo (J, D-94)', () => {
  // jsdom non implementa showModal() e close() di <dialog>: li si imita come fa il browser
  async function openDetails(value: StatusResponse, stale = false): Promise<HTMLElement> {
    const element = await render(value, stale);
    const dialog = element.querySelector('app-status-details dialog') as HTMLDialogElement;
    dialog.showModal = () => {
      dialog.open = true;
    };
    dialog.close = () => {
      dialog.open = false;
    };
    (element.querySelector('button.open') as HTMLButtonElement).click();
    return element;
  }

  it('toccando la scheda si aprono con i dati dello stato, senza i nomi dei giocatori', async () => {
    const element = await openDetails(
      status('IN_GIOCO', {
        server: { ...SERVER, slotsUsed: 5 },
        activeModCount: 981,
        ping: { ms: 33.6, method: 'tcp' },
        players: [{ name: 'Nome Giocatore', isAdmin: false, connectedMinutes: 3, vehicle: null }],
      }),
    );

    const dialog = element.querySelector('app-status-details dialog') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    const values = Array.from(dialog.querySelectorAll('dd')).map((dd) => text(dd));
    expect(values).toEqual(['5 / 8', '34 ms TCP', '981', 'Partita', 'Illschwang', '1.0']);
    expect(text(dialog)).toContain('In gioco');
    expect(text(dialog)).toContain('Ultimo controllo alle 21:22');
    expect(text(dialog)).not.toContain('non aggiornato');
    expect(text(dialog)).not.toContain('Nome Giocatore');
  });

  it('un dato vecchio è segnato «non aggiornato» e senza partita restano i trattini', async () => {
    const element = await openDetails(status('IRRAGGIUNGIBILE'), true);

    const dialog = element.querySelector('app-status-details dialog') as HTMLDialogElement;
    expect(text(dialog)).toContain('non aggiornato');
    expect(Array.from(dialog.querySelectorAll('dd')).map((dd) => text(dd))).toEqual([
      '—',
      '—',
      '—',
      '—',
      '—',
      '—',
    ]);
  });

  it('si chiudono con ✕ e con Esc', async () => {
    const element = await openDetails(status('IN_GIOCO'));
    const dialog = element.querySelector('app-status-details dialog') as HTMLDialogElement;

    (dialog.querySelector('button[aria-label="Chiudi i dettagli"]') as HTMLButtonElement).click();
    expect(dialog.open).toBe(false);

    (element.querySelector('button.open') as HTMLButtonElement).click();
    const cancel = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(dialog.open).toBe(false);
  });

  it('prima del primo dato non c’è nulla da aprire', async () => {
    const element = await render(null);

    expect(element.querySelector('button.open')).toBeNull();
    expect(element.querySelector('app-status-details dialog')).toBeNull();
  });
});

describe('StatusKpi: comandi Riavvia e Ferma nei dettagli (R-44, D-111)', () => {
  // jsdom non implementa showModal() e close() di <dialog>: il dialogo di conferma li usa quando si apre
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false;
    };
  });

  const buttons = (root: Element): string[] =>
    Array.from(root.querySelectorAll('.commands .buttons button')).map((b) => text(b));

  it('la scheda non ha pulsanti di comando: stanno nei dettagli, non sulla scheda', async () => {
    const element = await render(status('IN_GIOCO', { commandsEnabled: true }));

    expect(element.querySelector('app-kpi-card app-server-commands')).toBeNull();
    expect(element.querySelector('app-kpi-card .commands')).toBeNull();
    expect(element.querySelector('app-kpi-card button')).toBeNull();
    expect(element.querySelector('button.open app-server-commands')).toBeNull();
  });

  it('i dettagli hanno la scheda «Comandi della partita» con Riavvia e Ferma', async () => {
    const element = await render(status('IN_GIOCO', { commandsEnabled: true }));
    const details = element.querySelector('app-status-details') as HTMLElement;

    expect(text(details.querySelector('.commands h3'))).toBe('Comandi della partita');
    expect(buttons(details)).toEqual(['Riavvia', 'Ferma']);
  });

  it('il dato vecchio arriva ai comandi: pulsanti spenti e il perché', async () => {
    const element = await render(status('IN_GIOCO', { commandsEnabled: true }), true);
    const details = element.querySelector('app-status-details') as HTMLElement;

    const off = Array.from(details.querySelectorAll('.commands .buttons button')).map((b) =>
      b.getAttribute('aria-disabled'),
    );
    expect(off).toEqual(['true', 'true']);
    expect(text(details.querySelector('.commands .note'))).toBe(
      'Nessun comando su dati non aggiornati.',
    );
  });

  // Oggi a quell'ora, nel fuso del computer: il dialogo scrive il giorno solo se non è oggi
  const today = (hour: number, minute: number): string => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute).toISOString();
  };

  it('l’ultimo salvataggio dell’analisi arriva al dialogo di conferma', async () => {
    commandStore.dialog.set({
      command: 'stop',
      phase: 'confirm',
      settings: null,
      message: null,
      notSent: false,
    });
    const element = await render(status('IN_GIOCO', { commandsEnabled: true }), false, null, {
      savedAt: today(21, 5),
      analyzedAt: today(21, 22),
    });
    const body = element.querySelector('app-status-details .dialog .body') as HTMLElement;

    expect(text(body)).toContain('Ultimo salvataggio alle 21:05 (da analisi del log delle 21:22)');
  });
});
