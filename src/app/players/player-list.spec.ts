import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { Player, PlayerVehicle, StatusResponse } from '../../../shared/api-types';
import { PlayerList } from './player-list';

const SERVER = {
  name: 'Partita di prova',
  mapName: 'Illschwang',
  version: '1.0',
  slotsUsed: 0,
  slotsTotal: 8,
};

// Stato finto come lo manderebbe /api/status; nomi inventati, mai quelli reali (P-06)
function status(players: Player[], server: StatusResponse['server'] = SERVER): StatusResponse {
  return {
    state: 'IN_GIOCO',
    checkedAt: new Date(2026, 10, 4, 21, 22).toISOString(),
    server,
    players,
    activeModCount: null,
    ping: null,
    startup: null,
    runningSince: null,
    notes: [],
    commandsEnabled: false,
  };
}

async function render(value: StatusResponse | null): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(PlayerList);
  fixture.componentRef.setInput('status', value);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

function text(element: Element | null | undefined): string {
  return element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

function vehicle(overrides: Partial<PlayerVehicle>): PlayerVehicle {
  return {
    name: 'Trattore finto',
    category: 'TRACTORSM',
    type: 'tractor',
    levels: [{ fillType: 'DIESEL', level: 10 }],
    isAiActive: false,
    ...overrides,
  };
}

// Coppie [etichetta, valore] del primo giocatore, come le legge un utente
function fields(element: HTMLElement): string[][] {
  return Array.from(element.querySelectorAll('.player:first-child .field')).map((field) => [
    text(field.querySelector('dt')),
    text(field.querySelector('dd')),
  ]);
}

describe('PlayerList', () => {
  it('mostra intestazione con gli slot, nome, badge Admin e minuti, nell’ordine del feed', async () => {
    const element = await render(
      status(
        [
          { name: 'Giocatore2', isAdmin: false, connectedMinutes: 43, vehicle: null },
          { name: 'Giocatore1', isAdmin: true, connectedMinutes: 59, vehicle: null },
          { name: 'Giocatore3', isAdmin: false, connectedMinutes: 90, vehicle: null },
        ],
        { ...SERVER, slotsUsed: 3 },
      ),
    );

    expect(text(element.querySelector('h2'))).toBe('Giocatori online');
    expect(text(element.querySelector('.slots'))).toBe('3 su 8 slot');
    const rows = Array.from(element.querySelectorAll('.player'));
    expect(rows.map((row) => text(row.querySelector('.top')))).toEqual([
      'Giocatore2 connesso da 43 min',
      'Giocatore1 Admin connesso da 59 min',
      'Giocatore3 connesso da 90 min',
    ]);
    // Il badge compare solo per l'admin
    expect(element.querySelectorAll('.badge')).toHaveLength(1);
    expect(rows[1]?.querySelector('.badge')).not.toBeNull();
    expect(element.querySelector('.empty')).toBeNull();
    expect(text(element.querySelector('.free'))).toBe('5 slot liberi su 8');
  });

  it('un giocatore a piedi dice «Veicolo alla guida nessuno» e non mostra livelli né AI', async () => {
    const element = await render(
      status([{ name: 'Giocatore1', isAdmin: false, connectedMinutes: 5, vehicle: null }]),
    );

    expect(fields(element)).toEqual([['Veicolo alla guida', 'nessuno']]);
  });

  it('un giocatore in veicolo mostra nome, categoria · tipo, livelli all’italiana e AI', async () => {
    const element = await render(
      status([
        {
          name: 'Giocatore2',
          isAdmin: false,
          connectedMinutes: 138,
          vehicle: vehicle({
            levels: [
              { fillType: 'DIESEL', level: 308.97 },
              { fillType: 'AIR', level: 3096.5612 },
            ],
            isAiActive: false,
          }),
        },
      ]),
    );

    expect(fields(element)).toEqual([
      ['Veicolo alla guida', 'Trattore finto TRACTORSM · tractor'],
      ['Livelli', 'DIESEL 308,97 · AIR 3096,56'],
      ['Aiuto automatico (AI) attivo', 'no'],
    ]);
  });

  it('con l’AI attiva scrive «sì»', async () => {
    const element = await render(
      status([
        {
          name: 'Giocatore2',
          isAdmin: false,
          connectedMinutes: 1,
          vehicle: vehicle({ isAiActive: true }),
        },
      ]),
    );

    expect(fields(element)[2]).toEqual(['Aiuto automatico (AI) attivo', 'sì']);
  });

  it('con i livelli vuoti mostra «—» al posto dei livelli', async () => {
    const element = await render(
      status([
        {
          name: 'Giocatore2',
          isAdmin: false,
          connectedMinutes: 1,
          vehicle: vehicle({ levels: [] }),
        },
      ]),
    );

    expect(fields(element)[1]).toEqual(['Livelli', '—']);
  });

  it('con l’AI sconosciuta mostra «—», non «no» (P-09)', async () => {
    const element = await render(
      status([
        {
          name: 'Giocatore2',
          isAdmin: false,
          connectedMinutes: 1,
          vehicle: vehicle({ isAiActive: null }),
        },
      ]),
    );

    expect(fields(element)[2]).toEqual(['Aiuto automatico (AI) attivo', '—']);
  });

  it('con un solo slot libero scrive «1 slot libero su 8»', async () => {
    const element = await render(
      status([{ name: 'Giocatore1', isAdmin: false, connectedMinutes: 1, vehicle: null }], {
        ...SERVER,
        slotsUsed: 7,
      }),
    );

    expect(text(element.querySelector('.free'))).toBe('1 slot libero su 8');
  });

  it('non mostra coordinate: nessun numero x/y/z compare nella pagina', async () => {
    // Il contratto non ha le coordinate (R-20): se qualcuno le aggiungesse al template, qui sparirebbe la garanzia
    const element = await render(
      status([
        {
          name: 'Giocatore2',
          isAdmin: false,
          connectedMinutes: 1,
          vehicle: vehicle({}),
        },
      ]),
    );

    expect(text(element)).not.toMatch(/\b[xyz]\s*[:=]/i);
  });

  it('con zero giocatori e partita attiva dice «Nessun giocatore connesso»', async () => {
    const element = await render(status([]));

    expect(text(element.querySelector('.empty'))).toBe('Nessun giocatore connesso');
    expect(element.querySelector('.players')).toBeNull();
  });

  it('senza partita non afferma che non c’è nessuno (D-59)', async () => {
    const element = await render(status([], null));

    expect(text(element.querySelector('.empty'))).toBe('Nessuna partita attiva');
    expect(element.querySelector('.players')).toBeNull();
  });

  it('prima del primo dato mostra «—»', async () => {
    const element = await render(null);

    expect(text(element.querySelector('.empty'))).toBe('—');
    expect(element.querySelector('.players')).toBeNull();
  });
});
