import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { FreshnessBadge } from './freshness-badge';

// 21:22 nell'ora locale del browser, qualunque sia il fuso di chi lancia i test
const CHECKED_AT = new Date(2026, 10, 4, 21, 22, 30).toISOString();

async function render(checkedAt: string | null, stale: boolean): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(FreshnessBadge);
  fixture.componentRef.setInput('checkedAt', checkedAt);
  fixture.componentRef.setInput('stale', stale);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('FreshnessBadge', () => {
  it('con un dato valido mostra «aggiornato alle HH:mm» e il punto acceso', async () => {
    const element = await render(CHECKED_AT, false);

    expect(element.textContent?.trim()).toBe('aggiornato alle 21:22');
    expect(element.querySelector('.dot.on')).not.toBeNull();
    expect(element.classList.contains('stale')).toBe(false);
  });

  it('con un dato vecchio mostra «non aggiornato» con l’ora del dato e l’icona di avviso', async () => {
    const element = await render(CHECKED_AT, true);

    expect(element.textContent?.trim()).toBe('non aggiornato · dato delle 21:22');
    expect(element.querySelector('svg[data-icon="alert"]')).not.toBeNull();
    expect(element.classList.contains('stale')).toBe(true);
  });

  it('se la prima richiesta fallisce dice solo «non aggiornato»', async () => {
    const element = await render(null, true);

    expect(element.textContent?.trim()).toBe('non aggiornato');
  });

  it('prima del primo dato dice «in aggiornamento…», con il punto spento', async () => {
    const element = await render(null, false);

    expect(element.textContent?.trim()).toBe('in aggiornamento…');
    expect(element.querySelector('.dot')).not.toBeNull();
    expect(element.querySelector('.dot.on')).toBeNull();
  });
});
