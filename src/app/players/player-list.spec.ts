import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { Player, StatusResponse } from '../../../shared/api-types';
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

describe('PlayerList', () => {
  it('con la lista piena mostra nome, badge Admin e minuti, nell’ordine del feed', async () => {
    const element = await render(
      status([
        { name: 'Giocatore2', isAdmin: false, connectedMinutes: 43, vehicle: null },
        { name: 'Giocatore1', isAdmin: true, connectedMinutes: 59, vehicle: null },
        { name: 'Giocatore3', isAdmin: false, connectedMinutes: 90, vehicle: null },
      ]),
    );

    expect(text(element.querySelector('h2'))).toBe('Giocatori online');
    const rows = Array.from(element.querySelectorAll('.player'));
    expect(rows.map((row) => text(row))).toEqual([
      'Giocatore2 connesso da 43 min',
      'Giocatore1 Admin connesso da 59 min',
      'Giocatore3 connesso da 90 min',
    ]);
    // Il badge compare solo per l'admin
    expect(element.querySelectorAll('.badge')).toHaveLength(1);
    expect(rows[1]?.querySelector('.badge')).not.toBeNull();
    expect(element.querySelector('.empty')).toBeNull();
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
