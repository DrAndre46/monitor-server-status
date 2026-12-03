import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { FilterChips, type ChipOption } from './filter-chips';

type Id = 'tutte' | 'alto';

const OPTIONS: readonly ChipOption<Id>[] = [
  { id: 'tutte', label: 'Tutte', count: 12 },
  { id: 'alto', label: 'Alto', count: null },
];

async function render(): Promise<{ fixture: ComponentFixture<FilterChips<Id>>; chosen: Id[] }> {
  const fixture = TestBed.createComponent<FilterChips<Id>>(FilterChips);
  fixture.componentRef.setInput('legend', 'Impatto');
  fixture.componentRef.setInput('name', 'prova');
  fixture.componentRef.setInput('options', OPTIONS);
  fixture.componentRef.setInput('selected', 'tutte');
  const chosen: Id[] = [];
  fixture.componentInstance.selectedChange.subscribe((id) => chosen.push(id));
  await fixture.whenStable();
  return { fixture, chosen };
}

const root = (fixture: ComponentFixture<FilterChips<Id>>): HTMLElement =>
  fixture.nativeElement as HTMLElement;

const text = (element: Element | null | undefined): string =>
  element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('FilterChips (D-99)', () => {
  it('è un gruppo di radio con il suo nome e, per ogni voce, il numero', async () => {
    const { fixture } = await render();
    const radios = Array.from(root(fixture).querySelectorAll<HTMLInputElement>('input'));

    expect(text(root(fixture).querySelector('legend'))).toBe('Impatto');
    expect(Array.from(root(fixture).querySelectorAll('.option')).map((o) => text(o))).toEqual([
      'Tutte 12',
      'Alto —',
    ]);
    expect(radios.map((radio) => [radio.type, radio.name, radio.checked])).toEqual([
      ['radio', 'prova', true],
      ['radio', 'prova', false],
    ]);
  });

  it('un numero che non si sa è solo a vista', async () => {
    const { fixture } = await render();
    const counts = root(fixture).querySelectorAll('.count');

    expect(counts[0]?.hasAttribute('aria-hidden')).toBe(false);
    expect(counts[1]?.getAttribute('aria-hidden')).toBe('true');
  });

  it('comunica la voce scelta', async () => {
    const { fixture, chosen } = await render();
    root(fixture).querySelectorAll<HTMLInputElement>('input')[1]?.click();

    expect(chosen).toEqual(['alto']);
  });
});
