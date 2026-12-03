import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { SearchField } from './search-field';

async function render(): Promise<{ fixture: ComponentFixture<SearchField>; typed: string[] }> {
  const fixture = TestBed.createComponent(SearchField);
  fixture.componentRef.setInput('fieldId', 'prova');
  fixture.componentRef.setInput('label', 'Cerca per nome');
  fixture.componentRef.setInput('value', 'crai');
  const typed: string[] = [];
  fixture.componentInstance.valueChange.subscribe((value) => typed.push(value));
  await fixture.whenStable();
  return { fixture, typed };
}

function parts(fixture: ComponentFixture<SearchField>): {
  label: HTMLLabelElement;
  input: HTMLInputElement;
} {
  const root = fixture.nativeElement as HTMLElement;
  const label = root.querySelector('label');
  const input = root.querySelector('input');
  if (label === null || input === null) throw new Error('campo incompleto');
  return { label, input };
}

describe('SearchField (D-99)', () => {
  it('è un campo di ricerca con la sua etichetta e il valore ricevuto', async () => {
    const { label, input } = parts((await render()).fixture);

    expect(label.textContent?.trim()).toBe('Cerca per nome');
    expect(label.htmlFor).toBe('prova');
    expect(input.id).toBe('prova');
    expect(input.type).toBe('search');
    expect(input.value).toBe('crai');
  });

  it('è un campo di Material 3: l’etichetta segue il campo, che dice al CSS quando è vuoto (D-100)', async () => {
    const { fixture } = await render();
    const { label, input } = parts(fixture);

    expect((fixture.nativeElement as HTMLElement).classList).toContain('text-field');
    expect(input.getAttribute('placeholder')).toBe(' ');
    expect(input.nextElementSibling).toBe(label);
  });

  it('comunica ciò che si scrive', async () => {
    const { fixture, typed } = await render();
    const { input } = parts(fixture);
    input.value = 'fendt';
    input.dispatchEvent(new Event('input'));

    expect(typed).toEqual(['fendt']);
  });
});
