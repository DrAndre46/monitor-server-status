import { ApplicationRef } from '@angular/core';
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

async function setup(server: GameServer | null, loaded: boolean) {
  const fixture = TestBed.createComponent(ServerSummary);
  const element = fixture.nativeElement as HTMLElement;
  /** Cambia i dati come farebbe un nuovo stato dell'API e aspetta il disegno. */
  const update = async (next: GameServer | null, nextLoaded = true): Promise<void> => {
    fixture.componentRef.setInput('server', next);
    fixture.componentRef.setInput('loaded', nextLoaded);
    await fixture.whenStable();
  };
  await update(server, loaded);
  return { element, update };
}

async function render(server: GameServer | null, loaded: boolean): Promise<HTMLElement> {
  return (await setup(server, loaded)).element;
}

// In jsdom le immagini non si scaricano: l'errore di caricamento si simula con l'evento `error`
async function failImage(element: HTMLElement): Promise<void> {
  element.querySelector('img')?.dispatchEvent(new Event('error'));
  await TestBed.inject(ApplicationRef).whenStable();
}

const mapNote = (element: HTMLElement) => element.querySelector('.map-note')?.textContent?.trim();

// Coppie [etichetta, valore] nell'ordine in cui compaiono
function facts(element: HTMLElement): string[][] {
  return Array.from(element.querySelectorAll('.fact')).map((fact) => [
    fact.querySelector('dt')?.textContent?.trim() ?? '',
    fact.querySelector('dd')?.textContent?.trim() ?? '',
  ]);
}

describe('ServerSummary', () => {
  it('il pannello si chiama «Mappa» e sotto il sottotitolo «Partita» ha nome, mappa e versione (D-67)', async () => {
    const element = await render(SERVER, true);

    expect(element.querySelector('h2')?.textContent?.trim()).toBe('Mappa');
    expect(element.querySelector('h3')?.textContent?.trim()).toBe('Partita');
    expect(facts(element)).toEqual([
      ['Nome', 'Partita di prova'],
      ['Mappa', 'Illschwang'],
      ['Versione', '1.10.1.0'],
    ]);
  });

  it('se il feed non riporta la partita dice «Nessuna partita attiva»', async () => {
    const element = await render(null, true);

    expect(element.querySelector('.empty')?.textContent?.trim()).toBe('Nessuna partita attiva');
    expect(facts(element)).toEqual([]);
  });

  it('prima del primo dato mostra le voci con «—»', async () => {
    const element = await render(null, false);

    expect(facts(element).map(([, value]) => value)).toEqual(['—', '—', '—']);
    expect(element.querySelector('.empty')).toBeNull();
  });

  describe('immagine della mappa (T-14, D-62)', () => {
    it("con la partita chiede l'immagine al backend, sopra i dati, con un testo alternativo", async () => {
      const element = await render(SERVER, true);

      const image = element.querySelector('.map img');
      expect(image?.getAttribute('src')).toBe('/api/map');
      expect(image?.getAttribute('alt')).toBe('Mappa di Illschwang');
      // Larghezza e altezza riservano lo spazio prima che l'immagine arrivi
      expect(image?.getAttribute('width')).toBe('512');
      expect(image?.getAttribute('height')).toBe('512');
      // Immagine, poi il sottotitolo «Partita», poi i dati (D-67)
      expect(element.querySelector('.map')?.nextElementSibling?.matches('h3.subtitle')).toBe(true);
      expect(element.querySelector('h3')?.nextElementSibling?.matches('dl.facts')).toBe(true);
      expect(mapNote(element)).toBeUndefined();
    });

    it("prima del primo dato mostra il riquadro con «—» e non chiede l'immagine", async () => {
      const element = await render(null, false);

      expect(mapNote(element)).toBe('—');
      expect(element.querySelector('img')).toBeNull();
    });

    it("senza partita non chiede l'immagine e resta solo «Nessuna partita attiva»", async () => {
      const element = await render(null, true);

      expect(element.querySelector('.map')).toBeNull();
      expect(element.querySelector('img')).toBeNull();
      expect(element.querySelector('h3')).toBeNull();
      expect(element.querySelector('.empty')?.textContent?.trim()).toBe('Nessuna partita attiva');
    });

    it("se l'immagine non arriva mostra «Mappa non disponibile» (R-12)", async () => {
      const element = await render(SERVER, true);
      await failImage(element);

      expect(element.querySelector('img')).toBeNull();
      expect(mapNote(element)).toBe('Mappa non disponibile');
    });

    it('a ogni aggiornamento della stessa partita non riprova', async () => {
      const { element, update } = await setup(SERVER, true);
      await failImage(element);
      await update({ ...SERVER, slotsUsed: 6 });

      expect(element.querySelector('img')).toBeNull();
      expect(mapNote(element)).toBe('Mappa non disponibile');
    });

    it('riprova quando la partita sparisce e poi riparte', async () => {
      const { element, update } = await setup(SERVER, true);
      await failImage(element);
      await update(null);
      await update(SERVER);

      expect(element.querySelector('img')?.getAttribute('src')).toBe('/api/map');
      expect(mapNote(element)).toBeUndefined();
    });
  });

  it('non ha né anello né riga «Slot» (D-67)', async () => {
    const element = await render(SERVER, true);

    expect(element.querySelector('app-chart-canvas')).toBeNull();
    expect(element.querySelector('canvas')).toBeNull();
    expect(facts(element).map(([label]) => label)).not.toContain('Slot');
    expect(element.textContent).not.toContain('Slot');
  });

  it('prima del primo dato non mostra nessun segnaposto dell’anello', async () => {
    const element = await render(null, false);

    expect(element.querySelector('app-chart-canvas')).toBeNull();
    expect(element.textContent).not.toContain('Slot');
  });
});
