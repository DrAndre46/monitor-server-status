import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { LogFilters } from './log-filters';
import {
  NO_FILTERS,
  UNKNOWN_MOD,
  type ImpactFilter,
  type LogFilterState,
  type MessageCounts,
  type ModOption,
} from './log-view';

const MODS: ModOption[] = [
  { name: 'FS25_Crai2', messages: 107 },
  { name: UNKNOWN_MOD, messages: 5 },
];
const LEVELS = ['Error', 'Warning', 'Warning (percorso)'];
const COUNTS: MessageCounts = { alto: 125, medio: 40, basso: 3, unclassified: 7 };

// Tutto ciò che il componente comunica alla pagina, nell'ordine in cui arriva
interface Emitted {
  query: string[];
  mod: (string | null)[];
  impact: ImpactFilter[];
  level: (string | null)[];
  reset: number;
}

async function render(
  filters: Partial<LogFilterState> = {},
  mods: readonly ModOption[] = MODS,
): Promise<{ fixture: ComponentFixture<LogFilters>; emitted: Emitted }> {
  const fixture = TestBed.createComponent(LogFilters);
  fixture.componentRef.setInput('filters', { ...NO_FILTERS, ...filters });
  fixture.componentRef.setInput('mods', mods);
  fixture.componentRef.setInput('levels', LEVELS);
  fixture.componentRef.setInput('counts', COUNTS);
  const emitted: Emitted = { query: [], mod: [], impact: [], level: [], reset: 0 };
  fixture.componentInstance.queryChange.subscribe((value) => emitted.query.push(value));
  fixture.componentInstance.modChange.subscribe((value) => emitted.mod.push(value));
  fixture.componentInstance.impactChange.subscribe((value) => emitted.impact.push(value));
  fixture.componentInstance.levelChange.subscribe((value) => emitted.level.push(value));
  fixture.componentInstance.reset.subscribe(() => (emitted.reset += 1));
  await fixture.whenStable();
  return { fixture, emitted };
}

const root = (fixture: ComponentFixture<LogFilters>): HTMLElement =>
  fixture.nativeElement as HTMLElement;

function text(element: Element | null | undefined): string {
  return element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

function select(fixture: ComponentFixture<LogFilters>, id: string): HTMLSelectElement {
  const element = root(fixture).querySelector<HTMLSelectElement>(`#${id}`);
  if (element === null) throw new Error(`menu ${id} mancante`);
  return element;
}

const optionTexts = (element: HTMLSelectElement): string[] =>
  Array.from(element.options).map((option) => text(option));

describe('LogFilters', () => {
  it('ogni campo ha la sua etichetta (P-08)', async () => {
    const { fixture } = await render();
    const labels = Array.from(root(fixture).querySelectorAll('label[for]')).map(
      (label) => label.getAttribute('for') ?? '',
    );

    expect(labels).toEqual(['log-search', 'log-mod', 'log-level']);
    for (const id of labels) expect(root(fixture).querySelector(`#${id}`)).not.toBeNull();
    expect(text(root(fixture).querySelector('legend'))).toBe('Impatto');
  });

  it('il menu delle mod ha «Tutte le mod» e le mod con i loro messaggi', async () => {
    const { fixture } = await render();

    expect(optionTexts(select(fixture, 'log-mod'))).toEqual([
      'Tutte le mod',
      'FS25_Crai2 (107)',
      'Gioco / sconosciuta (5)',
    ]);
    expect(select(fixture, 'log-mod').value).toBe('');
  });

  it('con una mod nei filtri il menu la mostra scelta', async () => {
    const { fixture } = await render({ mod: 'FS25_Crai2' });

    expect(select(fixture, 'log-mod').value).toBe('FS25_Crai2');
  });

  it('il menu dei livelli elenca quelli dell’analisi', async () => {
    const { fixture } = await render({ level: 'Warning' });

    expect(optionTexts(select(fixture, 'log-level'))).toEqual(['Tutti i livelli', ...LEVELS]);
    expect(select(fixture, 'log-level').value).toBe('Warning');
  });

  it('i pulsanti dell’impatto hanno i loro numeri, con «Non classificati» a parte', async () => {
    const { fixture } = await render();
    const options = Array.from(root(fixture).querySelectorAll('.option')).map((o) => text(o));

    expect(options).toEqual([
      'Tutti 175',
      'Alto 125',
      'Medio 40',
      'Basso 3',
      'Non classificati 7',
    ]);
  });

  it('il pulsante dell’impatto scelto è selezionato', async () => {
    const { fixture } = await render({ impact: 'basso' });
    const checked = Array.from(root(fixture).querySelectorAll<HTMLInputElement>('.option input'))
      .filter((input) => input.checked)
      .map((input) => input.value);

    expect(checked).toEqual(['basso']);
  });

  it('comunica la ricerca, la mod, l’impatto e il livello scelti', async () => {
    const { fixture, emitted } = await render();

    const search = root(fixture).querySelector<HTMLInputElement>('input[type="search"]');
    if (search === null) throw new Error('campo di ricerca mancante');
    search.value = 'texture';
    search.dispatchEvent(new Event('input'));

    const mod = select(fixture, 'log-mod');
    mod.value = 'FS25_Crai2';
    mod.dispatchEvent(new Event('change'));

    const level = select(fixture, 'log-level');
    level.value = 'Error';
    level.dispatchEvent(new Event('change'));

    const medium = root(fixture).querySelector<HTMLInputElement>('input[value="medio"]');
    medium?.click();

    expect(emitted).toEqual({
      query: ['texture'],
      mod: ['FS25_Crai2'],
      level: ['Error'],
      impact: ['medio'],
      reset: 0,
    });
  });

  it('«Tutte le mod» e «Tutti i livelli» comunicano null', async () => {
    const { fixture, emitted } = await render({ mod: 'FS25_Crai2', level: 'Error' });

    for (const id of ['log-mod', 'log-level']) {
      const menu = select(fixture, id);
      menu.value = '';
      menu.dispatchEvent(new Event('change'));
    }

    expect(emitted.mod).toEqual([null]);
    expect(emitted.level).toEqual([null]);
  });

  it('dice che la ricerca vede solo gli esempi mostrati (P-09)', async () => {
    const { fixture } = await render();
    const input = root(fixture).querySelector('input[type="search"]');
    const hint = root(fixture).querySelector('#log-search-hint');

    expect(input?.getAttribute('aria-describedby')).toBe('log-search-hint');
    expect(text(hint)).toContain('al massimo 3 per gruppo');
  });

  describe('«Azzera i filtri»', () => {
    it('non c’è senza filtri', async () => {
      const { fixture } = await render();

      expect(root(fixture).querySelector('.reset')).toBeNull();
    });

    it.each<[string, Partial<LogFilterState>]>([
      ['la ricerca', { query: 'x' }],
      ['la mod', { mod: 'FS25_Crai2' }],
      ['l’impatto', { impact: 'alto' }],
      ['il livello', { level: 'Error' }],
    ])('compare con %s e comunica l’azzeramento', async (_name, filters) => {
      const { fixture, emitted } = await render(filters);
      const button = root(fixture).querySelector<HTMLButtonElement>('.reset');

      expect(text(button)).toBe('Azzera i filtri');
      button?.click();
      expect(emitted.reset).toBe(1);
    });
  });
});
