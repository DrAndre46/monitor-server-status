import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { SearchField } from './search-field';

async function render(
  labelInside = false,
): Promise<{ fixture: ComponentFixture<SearchField>; typed: string[] }> {
  const fixture = TestBed.createComponent(SearchField);
  fixture.componentRef.setInput('fieldId', 'prova');
  fixture.componentRef.setInput('label', 'Cerca per nome');
  fixture.componentRef.setInput('labelInside', labelInside);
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
    expect(input.hasAttribute('placeholder')).toBe(false);
  });

  it('con l’etichetta nel campo la scrive come suggerimento e la tiene per gli screen reader', async () => {
    const { label, input } = parts((await render(true)).fixture);

    expect(input.placeholder).toBe('Cerca per nome');
    expect(label.classList).toContain('inside');
    expect(label.textContent?.trim()).toBe('Cerca per nome');
  });

  it('comunica ciò che si scrive', async () => {
    const { fixture, typed } = await render();
    const { input } = parts(fixture);
    input.value = 'fendt';
    input.dispatchEvent(new Event('input'));

    expect(typed).toEqual(['fendt']);
  });
});
