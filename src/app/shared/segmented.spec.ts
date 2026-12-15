import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { Segmented, type SegmentOption } from './segmented';

type View = 'server' | 'modhub';

const OPTIONS: readonly SegmentOption<View>[] = [
  { id: 'server', label: 'Sul server' },
  { id: 'modhub', label: 'ModHub' },
];

@Component({
  imports: [Segmented],
  template: `<app-segmented
    legend="Vista"
    name="vista"
    [options]="options"
    [selected]="selected()"
    (selectedChange)="selected.set($event)"
  />`,
})
class Host {
  protected readonly options = OPTIONS;
  readonly selected = signal<View>('server');
}

describe('Segmented', () => {
  async function render() {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    return { fixture, root };
  }

  it('mostra una voce per opzione, come radio con lo stesso nome, e il nome del gruppo', async () => {
    const { root } = await render();
    const radios = Array.from(root.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios.map((radio) => radio.value)).toEqual(['server', 'modhub']);
    expect(radios.every((radio) => radio.name === 'vista')).toBe(true);
    expect(root.querySelector('legend')?.textContent).toBe('Vista');
    expect(Array.from(root.querySelectorAll('.segment')).map((s) => s.textContent?.trim())).toEqual(
      ['Sul server', 'ModHub'],
    );
  });

  it('segna la voce scelta', async () => {
    const { root } = await render();
    const radios = Array.from(root.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios.map((radio) => radio.checked)).toEqual([true, false]);
  });

  it('comunica la voce toccata e la segna', async () => {
    const { fixture, root } = await render();
    const second = root.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1];
    second?.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.selected()).toBe('modhub');
    const radios = Array.from(root.querySelectorAll<HTMLInputElement>('input[type="radio"]'));
    expect(radios.map((radio) => radio.checked)).toEqual([false, true]);
  });
});
