import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { Panel } from './panel';

// Ospite di prova con un'azione e un corpo, per vedere dove finisce ciascuno
@Component({
  imports: [Panel],
  template: `
    <app-panel heading="Partita">
      <span panel-subtitle class="below">Sotto il titolo</span>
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

  it('mette prima del titolo ciò che lo precede, per esempio la freccia «Indietro» (D-122)', async () => {
    @Component({
      imports: [Panel],
      template: `
        <app-panel heading="Catalogo">
          <button panel-leading type="button" class="before">Indietro</button>
          <button panel-actions type="button" class="after">Fine</button>
        </app-panel>
      `,
      changeDetection: ChangeDetectionStrategy.OnPush,
    })
    class WithLeading {}
    const fixture = TestBed.createComponent(WithLeading);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('header .start > .before + .titles h2')?.textContent?.trim()).toBe(
      'Catalogo',
    );
    // «Fine» sta fuori dal gruppo a sinistra, dall'altra parte dell'intestazione
    expect(element.querySelector('header > .after')?.textContent?.trim()).toBe('Fine');
  });

  it('mette sotto il titolo la riga che lo accompagna (D-99)', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('header h2 + .below')?.textContent?.trim()).toBe(
      'Sotto il titolo',
    );
  });

  // jsdom non calcola il layout: si controlla la regola che tiene la card alta quanto la riga (vista in browser).
  // Senza `height: 100%` sull'host, quello della card (`.panel`) non ha un'altezza di riferimento e resta alta
  // quanto il suo contenuto: due pannelli nella stessa riga della Home avrebbero altezze diverse
  it('l’host riempie l’altezza della riga della griglia, così la card è alta quanto la riga', async () => {
    const fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
    const host = (fixture.nativeElement as HTMLElement).querySelector('app-panel');

    expect(host).not.toBeNull();
    expect(getComputedStyle(host as Element).height).toBe('100%');
  });
});
