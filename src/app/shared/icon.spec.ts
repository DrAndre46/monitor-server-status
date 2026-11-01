import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { ICONS, Icon } from './icon';

async function render(name: string): Promise<HTMLElement> {
  const fixture = TestBed.createComponent(Icon);
  fixture.componentRef.setInput('name', name);
  await fixture.whenStable();
  return fixture.nativeElement as HTMLElement;
}

describe('Icon', () => {
  it('mostra l’SVG giusto per ogni nome', async () => {
    for (const [name, paths] of Object.entries(ICONS)) {
      const svg = (await render(name)).querySelector('svg');
      expect(svg?.getAttribute('data-icon')).toBe(name);
      const drawn = Array.from(svg?.querySelectorAll('path') ?? []).map((p) => p.getAttribute('d'));
      expect(drawn).toEqual([...paths]);
    }
  });

  it('è decorativa: nascosta agli screen reader', async () => {
    const svg = (await render('home')).querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
  });

  it('ignora un nome sconosciuto senza disegnare nulla', async () => {
    for (const name of ['', 'inesistente', 'constructor', 'toString']) {
      expect((await render(name)).querySelector('svg')).toBeNull();
    }
  });
});
