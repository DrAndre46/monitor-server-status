import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { Panel } from './panel';

// Ospite di prova con un'azione e un corpo, per vedere dove finisce ciascuno
@Component({
  imports: [Panel],
  template: `
    <app-panel heading="Partita">
      <button panel-actions type="button">Azione</button>
      <p class="body">Corpo</p>
    </app-panel>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class Host {}

describe('Panel', () => {
  it('mette il titolo e le azioni in testa e il resto nel corpo', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;

    const head = element.querySelector('header');
    expect(head?.querySelector('h2')?.textContent?.trim()).toBe('Partita');
    expect(head?.querySelector('button')?.textContent?.trim()).toBe('Azione');
    expect(head?.querySelector('.body')).toBeNull();
    expect(element.querySelector('section > .body')?.textContent?.trim()).toBe('Corpo');
  });
});
