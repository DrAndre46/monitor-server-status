import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { StatusResponse } from '../../../shared/api-types';
import { StatusStore } from '../core/status-store';
import { Players } from './players';

describe('Players', () => {
  it('mostra il pannello con i giocatori dello StatusStore', async () => {
    const current = signal<StatusResponse | null>({
      state: 'IN_GIOCO',
      checkedAt: new Date(2026, 10, 4, 21, 22).toISOString(),
      server: { name: 'Prova', mapName: 'Mappa', version: '1.0', slotsUsed: 1, slotsTotal: 8 },
      players: [{ name: 'Giocatore1', isAdmin: false, connectedMinutes: 12, vehicle: null }],
      activeModCount: null,
      ping: null,
      startup: null,
      runningSince: null,
      notes: [],
      commandsEnabled: false,
    });
    TestBed.configureTestingModule({
      providers: [{ provide: StatusStore, useValue: { status: current } }],
    });
    const fixture = TestBed.createComponent(Players);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('app-player-list h2')?.textContent?.trim()).toBe(
      'Giocatori online',
    );
    expect(element.querySelector('.player')?.textContent).toContain('Giocatore1');
  });
});
