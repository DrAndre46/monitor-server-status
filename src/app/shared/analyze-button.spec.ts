import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { AnalyzeButton } from './analyze-button';

// Ospite di prova: passa lo stato come lo farebbe il pannello e conta i clic
@Component({
  imports: [AnalyzeButton],
  template: `<app-analyze-button
    [loading]="loading()"
    [cooldownSec]="cooldownSec()"
    [emphasized]="emphasized()"
    (pressed)="presses = presses + 1"
  />`,
})
class Host {
  readonly loading = signal(false);
  readonly cooldownSec = signal(0);
  readonly emphasized = signal(false);
  presses = 0;
}

async function render(): Promise<{
  fixture: ComponentFixture<Host>;
  button: () => HTMLButtonElement;
  stable: () => Promise<void>;
}> {
  const fixture = TestBed.createComponent(Host);
  await fixture.whenStable();
  const element = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    button: () => element.querySelector('button') as HTMLButtonElement,
    stable: () => fixture.whenStable(),
  };
}

const text = (button: HTMLElement): string => button.textContent?.replace(/\s+/g, ' ').trim() ?? '';

describe('AnalyzeButton', () => {
  it('a riposo dice «Analizza log», è attivo e un clic lo comunica', async () => {
    const { fixture, button } = await render();

    expect(text(button())).toBe('Analizza log');
    expect(button().disabled).toBe(false);
    expect(button().getAttribute('aria-label')).toBeNull();
    button().click();
    expect(fixture.componentInstance.presses).toBe(1);
  });

  it('durante la richiesta mostra l’avanzamento, è spento e non comunica clic', async () => {
    const { fixture, button, stable } = await render();
    fixture.componentInstance.loading.set(true);
    await stable();

    expect(text(button())).toBe('Analisi in corso…');
    expect(button().disabled).toBe(true);
    expect(button().getAttribute('aria-busy')).toBe('true');
    expect(button().getAttribute('aria-label')).toBe('Analisi del log in corso');
    expect(button().querySelector('.spinner')).not.toBeNull();
    button().click();
    expect(fixture.componentInstance.presses).toBe(0);
  });

  it('durante l’attesa dice «Riprova tra N s», con i secondi che scendono, ed è spento', async () => {
    const { fixture, button, stable } = await render();
    fixture.componentInstance.cooldownSec.set(42);
    await stable();

    expect(text(button())).toBe('Riprova tra 42 s');
    expect(button().disabled).toBe(true);
    expect(button().getAttribute('aria-label')).toBe('Analizza log: disponibile tra 42 s');
    expect(button().querySelector('.spinner')).toBeNull();
    button().click();
    expect(fixture.componentInstance.presses).toBe(0);

    fixture.componentInstance.cooldownSec.set(41);
    await stable();
    expect(text(button())).toBe('Riprova tra 41 s');
  });

  it('a fine attesa torna «Analizza log» e un clic funziona di nuovo', async () => {
    const { fixture, button, stable } = await render();
    fixture.componentInstance.cooldownSec.set(1);
    await stable();
    fixture.componentInstance.cooldownSec.set(0);
    await stable();

    expect(text(button())).toBe('Analizza log');
    expect(button().disabled).toBe(false);
    button().click();
    expect(fixture.componentInstance.presses).toBe(1);
  });

  it('durante la richiesta l’avanzamento vale più dell’attesa che parte dal clic', async () => {
    const { fixture, button, stable } = await render();
    fixture.componentInstance.loading.set(true);
    fixture.componentInstance.cooldownSec.set(60);
    await stable();

    expect(text(button())).toBe('Analisi in corso…');
  });

  it('prima di un’analisi può essere in evidenza (pulsante principale)', async () => {
    const { fixture, button, stable } = await render();
    expect(button().classList.contains('btn-primary')).toBe(false);

    fixture.componentInstance.emphasized.set(true);
    await stable();
    expect(button().classList.contains('btn-primary')).toBe(true);
  });
});
