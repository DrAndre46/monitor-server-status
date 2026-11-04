import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { type GameServer, ServerSummary } from './server-summary';

const SERVER: GameServer = {
  name: 'Partita di prova',
  mapName: 'Illschwang',
  version: '1.10.1.0',
  slotsUsed: 5,
  slotsTotal: 8,
};

async function render(server: GameServer | null, loaded: boolean): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(ServerSummary);
  fixture.componentRef.setInput('server', server);
  fixture.componentRef.setInput('loaded', loaded);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

// Coppie [etichetta, valore] nell'ordine in cui compaiono
function facts(element: HTMLElement): string[][] {
  return Array.from(element.querySelectorAll('.fact')).map((fact) => [
    fact.querySelector('dt')?.textContent?.trim() ?? '',
    fact.querySelector('dd')?.textContent?.trim() ?? '',
  ]);
}

describe('ServerSummary', () => {
  it('mostra nome, mappa, versione e slot della partita', async () => {
    const element = await render(SERVER, true);

    expect(element.querySelector('h2')?.textContent?.trim()).toBe('Partita');
    expect(facts(element)).toEqual([
      ['Nome', 'Partita di prova'],
      ['Mappa', 'Illschwang'],
      ['Versione', '1.10.1.0'],
      ['Slot', '5 / 8'],
    ]);
  });

  it('se il feed non riporta la partita dice «Nessuna partita attiva»', async () => {
    const element = await render(null, true);

    expect(element.querySelector('.empty')?.textContent?.trim()).toBe('Nessuna partita attiva');
    expect(facts(element)).toEqual([]);
  });

  it('prima del primo dato mostra le voci con «—»', async () => {
    const element = await render(null, false);

    expect(facts(element).map(([, value]) => value)).toEqual(['—', '—', '—', '—']);
    expect(element.querySelector('.empty')).toBeNull();
  });
});
