import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { IconName } from './icon';
import { KpiCard } from './kpi-card';

// Ospite di prova: il valore della card arriva dal contenuto, come nella Home
@Component({
  imports: [KpiCard],
  template: `<app-kpi-card label="Mod attive" [icon]="icon()" [support]="support()"
    >1001</app-kpi-card
  >`,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class Host {
  readonly icon = signal<IconName | null>('mods');
  readonly support = signal<string | null>('nel salvataggio');
}

async function render(icon: IconName | null, support: string | null): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.icon.set(icon);
  fixture.componentInstance.support.set(support);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

function text(element: Element | null): string {
  return element?.textContent?.trim() ?? '';
}

describe('KpiCard', () => {
  it('mostra etichetta, valore, riga di supporto e icona', async () => {
    const element = await render('mods', 'nel salvataggio');

    expect(text(element.querySelector('h2'))).toBe('Mod attive');
    expect(text(element.querySelector('.value'))).toBe('1001');
    expect(text(element.querySelector('.support'))).toBe('nel salvataggio');
    expect(element.querySelector('svg[data-icon="mods"]')).not.toBeNull();
  });

  it('senza icona e senza riga di supporto non li disegna', async () => {
    const element = await render(null, null);

    expect(element.querySelector('svg')).toBeNull();
    expect(element.querySelector('.support')).toBeNull();
  });
});
