import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { LogAnalysis, ModInfo, ModReport, ModsResponse } from '../../../shared/api-types';
import type { ManageAvailability } from './mod-manage-view';
import { ModTable, NO_ANALYSIS } from './mod-table';

// Mod inventate, mai quelle del server vero (P-06)
function mod(name: string, title: string, overrides: Partial<ModInfo> = {}): ModInfo {
  return {
    name,
    title,
    author: 'Autore finto',
    version: '1.0.0.0',
    hash: '0123456789abcdef',
    isDlc: name.startsWith('pdlc_'),
    ...overrides,
  };
}

const ACTIVE: ModInfo[] = [
  mod('FS25_Trattore', 'Trattore Rosso', { author: 'Officina, Bianchi', version: '1.0.0.0 [RC]' }),
  mod('FS25_Citta', 'Città Grande'),
  mod('pdlc_pacchettoProva', 'Pacchetto di prova', { author: 'GIANTS Software' }),
];

const MODS: ModsResponse = {
  checkedAt: new Date(2026, 10, 11, 21, 7).toISOString(),
  active: ACTIVE,
};

function report(
  name: string,
  status: ModReport['status'],
  title: string | null = null,
  version: string | null = null,
): ModReport {
  return {
    name,
    title,
    version,
    status,
    discardReason: status === 'scartata' ? `Error: Missing title in mod ${name}` : null,
    inSavegame: null,
    counts: { alto: 0, medio: 0, basso: 0 },
  };
}

// Solo la parte delle mod conta per la tabella: il resto è un'analisi vuota
function analysis(reports: ModReport[]): LogAnalysis {
  return {
    analyzedAt: new Date(2026, 10, 11, 21, 10).toISOString(),
    file: { name: 'log_finto.txt', sizeBytes: 1000 },
    session: { startedAt: null, enteredGameplayAt: null, lastSaveAt: null },
    totals: { alto: 0, medio: 0, basso: 0, unclassified: 0 },
    noise: [],
    mods: { presentCount: 0, addedCount: 0, dlcCount: 0, reports },
    groups: [],
    conflicts: [],
    savegameRead: true,
  };
}

const ANALYSIS = analysis([
  report('FS25_NonScelta', 'non-caricata'),
  report('FS25_AltraNonScelta', 'non-caricata', 'Altra mod', '2.1.0.0'),
  report('FS25_SenzaTitolo', 'scartata'),
  report('FS25_Trattore', 'attiva', 'Trattore Rosso'),
]);

interface Inputs {
  mods?: ModsResponse | null;
  analysis?: LogAnalysis | null;
  error?: string | null;
  loading?: boolean;
  manage?: ManageAvailability;
}

async function render(inputs: Inputs = {}): Promise<ComponentFixture<ModTable>> {
  const fixture = TestBed.createComponent(ModTable);
  fixture.componentRef.setInput('mods', inputs.mods === undefined ? MODS : inputs.mods);
  fixture.componentRef.setInput('analysis', inputs.analysis ?? null);
  fixture.componentRef.setInput('error', inputs.error ?? null);
  fixture.componentRef.setInput('loading', inputs.loading ?? false);
  fixture.componentRef.setInput('manage', inputs.manage ?? { kind: 'hidden' });
  await fixture.whenStable();
  return fixture;
}

const root = (fixture: ComponentFixture<ModTable>): HTMLElement =>
  fixture.nativeElement as HTMLElement;

function text(element: Element | null | undefined): string {
  return element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

// Celle di ogni riga, come le legge un utente: [titolo, nome tecnico, autore, versione]
function rows(fixture: ComponentFixture<ModTable>): string[][] {
  return Array.from(root(fixture).querySelectorAll('tbody tr')).map((tr) =>
    Array.from(tr.querySelectorAll('td')).map((td) => text(td)),
  );
}

const summary = (fixture: ComponentFixture<ModTable>) =>
  text(root(fixture).querySelector('[role="status"]'));

async function search(fixture: ComponentFixture<ModTable>, value: string): Promise<void> {
  const input = root(fixture).querySelector<HTMLInputElement>('input[type="search"]');
  if (input === null) throw new Error('campo di ricerca mancante');
  input.value = value;
  input.dispatchEvent(new Event('input'));
  await fixture.whenStable();
}

async function choose(fixture: ComponentFixture<ModTable>, label: string): Promise<void> {
  const option = Array.from(root(fixture).querySelectorAll('.option')).find((o) =>
    text(o).startsWith(label),
  );
  const radio = option?.querySelector<HTMLInputElement>('input[type="radio"]');
  if (!radio) throw new Error(`filtro ${label} mancante`);
  radio.click();
  await fixture.whenStable();
}

// Testo di ogni filtro con il suo numero, per esempio «Attive 3»
function options(fixture: ComponentFixture<ModTable>): string[] {
  return Array.from(root(fixture).querySelectorAll('.option')).map((o) => text(o));
}

describe('ModTable', () => {
  it('prima del dato mostra «—», nessuna tabella e i conteggi sconosciuti', async () => {
    const fixture = await render({ mods: null });

    expect(summary(fixture)).toBe('—');
    expect(root(fixture).querySelector('table')).toBeNull();
    expect(options(fixture)).toEqual(['Attive —', 'Non caricate 0', 'Scartate 0']);
    expect(root(fixture).querySelector('.read-at')).toBeNull();
  });

  it('mostra le mod attive con titolo, nome tecnico, autore e versione, nell’ordine del feed (R-30)', async () => {
    const fixture = await render();

    expect(rows(fixture)).toEqual([
      ['Trattore Rosso', 'FS25_Trattore', 'Autore Officina, Bianchi', 'Versione 1.0.0.0 [RC]'],
      ['Città Grande', 'FS25_Citta', 'Autore Autore finto', 'Versione 1.0.0.0'],
      [
        'Pacchetto di prova DLC',
        'pdlc_pacchettoProva',
        'Autore GIANTS Software',
        'Versione 1.0.0.0',
      ],
    ]);
    expect(summary(fixture)).toBe('3 mod');
    expect(text(root(fixture).querySelector('h2'))).toBe('Elenco delle mod');
    // Sotto il titolo del pannello, non di fianco (D-99)
    expect(text(root(fixture).querySelector('.heading + .read-at'))).toBe('Letto alle 21:07');
  });

  it('segna come DLC solo le mod pdlc_ (R-30)', async () => {
    const fixture = await render();
    const badges = Array.from(root(fixture).querySelectorAll('tbody .badge'));

    expect(badges.map((badge) => text(badge.closest('tr')?.querySelector('.name')))).toEqual([
      'pdlc_pacchettoProva',
    ]);
    expect(badges.map((badge) => text(badge))).toEqual(['DLC']);
  });

  it('è una tabella con intestazioni e ruoli espliciti, anche quando le righe diventano blocchi', async () => {
    const fixture = await render();
    const table = root(fixture).querySelector('table');

    expect(table?.getAttribute('role')).toBe('table');
    expect(table?.getAttribute('aria-label')).toBe('Mod attive');
    expect(Array.from(root(fixture).querySelectorAll('th')).map((th) => text(th))).toEqual([
      'Titolo',
      'Nome tecnico',
      'Autore',
      'Versione',
    ]);
    expect(root(fixture).querySelectorAll('[role="cell"]')).toHaveLength(12);
  });

  it('un titolo vuoto nel feed si mostra «—»', async () => {
    const fixture = await render({
      mods: { ...MODS, active: [mod('FS25_SenzaNome', '  ')] },
    });

    expect(rows(fixture)[0]?.[0]).toBe('—');
  });

  it('con il feed senza mod dice «Nessuna mod nel feed»', async () => {
    const fixture = await render({ mods: { ...MODS, active: [] } });

    expect(summary(fixture)).toBe('Nessuna mod nel feed');
    expect(root(fixture).querySelector('table')).toBeNull();
    expect(options(fixture)[0]).toBe('Attive 0');
  });

  describe('ricerca (R-30)', () => {
    it('trova per titolo, senza maiuscole né accenti', async () => {
      const fixture = await render();
      await search(fixture, 'CITTA');

      expect(rows(fixture).map((r) => r[1])).toEqual(['FS25_Citta']);
      expect(summary(fixture)).toBe('1 di 3 mod');
    });

    it('trova per nome tecnico', async () => {
      const fixture = await render();
      await search(fixture, 'pdlc_');

      expect(rows(fixture).map((r) => r[1])).toEqual(['pdlc_pacchettoProva']);
    });

    it('non cerca nell’autore: «GIANTS» non trova il DLC', async () => {
      const fixture = await render();
      await search(fixture, 'giants');

      expect(summary(fixture)).toBe('Nessuna mod trovata');
      expect(root(fixture).querySelector('table')).toBeNull();
    });

    it('ignora gli spazi ai lati e, svuotata, torna all’elenco intero', async () => {
      const fixture = await render();
      await search(fixture, '  trattore ');
      expect(rows(fixture)).toHaveLength(1);

      await search(fixture, '');
      expect(rows(fixture)).toHaveLength(3);
      expect(summary(fixture)).toBe('3 mod');
    });
  });

  describe('filtro per stato', () => {
    it('le attive sono scelte all’apertura', async () => {
      const fixture = await render();
      const checked = root(fixture).querySelector<HTMLInputElement>('input[type="radio"]:checked');

      expect(checked?.value).toBe('attive');
      expect(options(fixture)).toEqual(['Attive 3', 'Non caricate 0', 'Scartate 0']);
    });

    it('prima di un’analisi lo 0 ha accanto la spiegazione, dopo no (D-95)', async () => {
      const before = await render();
      expect(text(root(before).querySelector('.pending') as Element)).toBe(
        'Non caricate, scartate, problemi e conflitti si contano con «Analizza log» nella Home.',
      );

      const after = await render({ analysis: ANALYSIS });
      expect(root(after).querySelector('.pending')).toBeNull();
    });

    it.each(['Non caricate', 'Scartate'])(
      'senza analisi «%s» rimanda ad «Analizza log» (D-77, T-23)',
      async (label) => {
        const fixture = await render();
        await choose(fixture, label);

        expect(summary(fixture)).toBe(NO_ANALYSIS);
        expect(summary(fixture)).toContain('Analizza log');
        expect(root(fixture).querySelector('table')).toBeNull();
      },
    );

    it('con l’analisi mostra le non caricate: la versione c’è se il log la dà, «—» per titolo e autore (D-81)', async () => {
      const fixture = await render({ analysis: ANALYSIS });
      expect(options(fixture)).toEqual(['Attive 3', 'Non caricate 2', 'Scartate 1']);

      await choose(fixture, 'Non caricate');

      expect(rows(fixture)).toEqual([
        ['—', 'FS25_NonScelta', 'Autore —', 'Versione —'],
        ['Altra mod', 'FS25_AltraNonScelta', 'Autore —', 'Versione 2.1.0.0'],
      ]);
      expect(root(fixture).querySelector('table')?.getAttribute('aria-label')).toBe(
        'Mod non caricate',
      );
    });

    it('con l’analisi mostra le scartate, senza le mod attive dei report', async () => {
      const fixture = await render({ analysis: ANALYSIS });
      await choose(fixture, 'Scartate');

      expect(rows(fixture).map((r) => r[1])).toEqual(['FS25_SenzaTitolo']);
      expect(summary(fixture)).toBe('1 mod');
    });

    it('con un’analisi senza scartate dice «Nessuna mod scartata»', async () => {
      const fixture = await render({ analysis: analysis([report('FS25_X', 'non-caricata')]) });
      await choose(fixture, 'Scartate');

      expect(summary(fixture)).toBe('Nessuna mod scartata');
    });

    it('i numeri dei filtri contano le mod che corrispondono alla ricerca (D-99)', async () => {
      const fixture = await render({ analysis: ANALYSIS });
      await search(fixture, 'altra');

      expect(options(fixture)).toEqual(['Attive 0', 'Non caricate 1', 'Scartate 0']);

      await search(fixture, 'FS25_');
      expect(options(fixture)).toEqual(['Attive 2', 'Non caricate 2', 'Scartate 1']);

      await search(fixture, '  ');
      expect(options(fixture)).toEqual(['Attive 3', 'Non caricate 2', 'Scartate 1']);
    });

    it('durante una ricerca le attive restano «—» finché il feed non risponde (D-99)', async () => {
      const fixture = await render({ mods: null, analysis: ANALYSIS });
      await search(fixture, 'altra');

      expect(options(fixture)).toEqual(['Attive —', 'Non caricate 1', 'Scartate 0']);
    });

    it('la ricerca vale anche dentro il filtro scelto', async () => {
      const fixture = await render({ analysis: ANALYSIS });
      await choose(fixture, 'Non caricate');
      await search(fixture, 'altra');

      expect(rows(fixture).map((r) => r[1])).toEqual(['FS25_AltraNonScelta']);
      expect(summary(fixture)).toBe('1 di 2 mod');

      await choose(fixture, 'Attive');
      expect(summary(fixture)).toBe('Nessuna mod trovata');
    });
  });

  describe('errore della lettura', () => {
    it('mostra l’errore con «Riprova», che avvisa la pagina', async () => {
      const fixture = await render({
        mods: null,
        error: 'Il feed del server non è raggiungibile.',
      });
      let retries = 0;
      fixture.componentInstance.retry.subscribe(() => retries++);

      expect(text(root(fixture).querySelector('[role="alert"]'))).toBe(
        'Il feed del server non è raggiungibile.',
      );
      root(fixture).querySelector<HTMLButtonElement>('.error button')?.click();
      expect(retries).toBe(1);
    });

    it('durante il nuovo tentativo «Riprova» è disattivato', async () => {
      const fixture = await render({ mods: null, error: 'Errore finto', loading: true });
      const button = root(fixture).querySelector<HTMLButtonElement>('.error button');

      expect(button?.disabled).toBe(true);
      expect(text(button)).toBe('Nuovo tentativo…');
    });

    it('senza errore non mostra nessun avviso', async () => {
      const fixture = await render();

      expect(root(fixture).querySelector('[role="alert"]')).toBeNull();
    });
  });
});

describe('ModTable: «Gestisci» (T-51, scelte 1B e 4A)', () => {
  const manageButton = (fixture: ComponentFixture<ModTable>): HTMLButtonElement | undefined =>
    Array.from(root(fixture).querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => text(button) === 'Gestisci',
    );
  const note = (fixture: ComponentFixture<ModTable>): string =>
    text(root(fixture).querySelector('.manage-note'));

  it('con la gestione disponibile c’è il pulsante e nessuna nota; il clic lo comunica', async () => {
    const fixture = await render({ manage: { kind: 'ready' } });
    let started = 0;
    fixture.componentInstance.manageStart.subscribe(() => started++);

    expect(note(fixture)).toBe('');
    manageButton(fixture)?.click();

    expect(started).toBe(1);
  });

  it('se non si può, niente pulsante e il motivo scritto nel pannello', async () => {
    const fixture = await render({
      manage: {
        kind: 'blocked',
        text: 'Le mod si cambiano a partita ferma: ferma prima la partita.',
      },
    });

    expect(manageButton(fixture)).toBeUndefined();
    expect(note(fixture)).toBe('Le mod si cambiano a partita ferma: ferma prima la partita.');
  });

  it('se la gestione non esiste (sito non di produzione) non c’è né pulsante né nota', async () => {
    const fixture = await render();

    expect(manageButton(fixture)).toBeUndefined();
    expect(note(fixture)).toBe('');
  });
});
