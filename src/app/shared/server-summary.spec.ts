import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { provideFakeCharts } from './chart-canvas.testing';
import { type GameServer, ServerSummary } from './server-summary';

const SERVER: GameServer = {
  name: 'Partita di prova',
  mapName: 'Illschwang',
  version: '1.10.1.0',
  slotsUsed: 5,
  slotsTotal: 8,
};

// Chart.js finto: jsdom non ha un canvas vero (chart-canvas.testing.ts)
let fake: ReturnType<typeof provideFakeCharts>;

async function setup(server: GameServer | null, loaded: boolean) {
  TestBed.configureTestingModule({ providers: fake.providers });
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

// Il disegno con Chart.js parte dopo il primo render ed è asincrono
async function settle(): Promise<void> {
  await TestBed.inject(ApplicationRef).whenStable();
  await new Promise((resolve) => setTimeout(resolve));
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
  beforeEach(() => {
    fake = provideFakeCharts();
  });

  it("mostra nome, mappa e versione della partita; gli slot sono nell'anello (D-63)", async () => {
    const element = await render(SERVER, true);

    expect(element.querySelector('h2')?.textContent?.trim()).toBe('Partita');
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
      expect(element.querySelector('.map')?.nextElementSibling?.matches('dl.facts')).toBe(true);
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

  describe('anello degli slot (T-33, D-63)', () => {
    const legend = (element: HTMLElement) =>
      Array.from(element.querySelectorAll('app-chart-canvas .item')).map((item) =>
        item.textContent?.replace(/\s+/g, ' ').trim(),
      );

    it("con la partita mostra l'anello sotto i dati, con legenda, numero al centro e aria-label", async () => {
      const element = await render(SERVER, true);

      const ring = element.querySelector('app-chart-canvas');
      expect(ring?.previousElementSibling?.matches('dl.facts')).toBe(true);
      expect(ring?.querySelector('canvas')?.getAttribute('aria-label')).toBe(
        'Slot occupati: 5 su 8',
      );
      expect(ring?.querySelector('.center')?.textContent?.trim()).toBe('5 / 8');
      expect(legend(element)).toEqual(['Occupati 5', 'Liberi 3']);
      expect(element.querySelector('.slots-pending')).toBeNull();
    });

    it('prima del primo dato mostra il segnaposto con «—» e non disegna nulla', async () => {
      const element = await render(null, false);
      await settle();

      expect(element.querySelector('app-chart-canvas')).toBeNull();
      expect(element.querySelector('.ring-pending')?.textContent?.trim()).toBe('—');
      expect(element.querySelector('.slots-title')?.textContent?.trim()).toBe('Slot');
      expect(fake.charts).toHaveLength(0);
    });

    it("senza partita non mostra né l'anello né il segnaposto", async () => {
      const element = await render(null, true);

      expect(element.querySelector('app-chart-canvas')).toBeNull();
      expect(element.querySelector('.slots-pending')).toBeNull();
    });

    it('a ogni aggiornamento della partita aggiorna lo stesso anello', async () => {
      const { element, update } = await setup(SERVER, true);
      await settle();
      await update({ ...SERVER, slotsUsed: 6 });

      expect(fake.charts).toHaveLength(1);
      expect(fake.charts[0]?.configs.at(-1)?.data.datasets[0]?.data).toEqual([6, 2]);
      expect(element.querySelector('.center')?.textContent?.trim()).toBe('6 / 8');
    });
  });
});
