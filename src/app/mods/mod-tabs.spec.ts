import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { ModTabs, type ModsTab, type TabItem } from './mod-tabs';

const TABS: readonly TabItem[] = [
  { id: 'elenco', label: 'Elenco', count: null },
  { id: 'problemi', label: 'Problemi', count: 73 },
  { id: 'conflitti', label: 'Conflitti', count: 0 },
  { id: 'non-aggiunte', label: 'Non aggiunte', count: 14 },
];

async function render(
  selected: ModsTab = 'elenco',
): Promise<{ fixture: ComponentFixture<ModTabs>; chosen: ModsTab[] }> {
  const fixture = TestBed.createComponent(ModTabs);
  fixture.componentRef.setInput('tabs', TABS);
  fixture.componentRef.setInput('selected', selected);
  const chosen: ModsTab[] = [];
  fixture.componentInstance.selectedChange.subscribe((id) => chosen.push(id));
  await fixture.whenStable();
  return { fixture, chosen };
}

const tabs = (fixture: ComponentFixture<ModTabs>): HTMLButtonElement[] =>
  Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('[role="tab"]'));

const text = (element: Element): string => element.textContent?.replace(/\s+/g, ' ').trim() ?? '';

function press(button: HTMLButtonElement | undefined, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, cancelable: true });
  button?.dispatchEvent(event);
  return event;
}

describe('ModTabs (D-99)', () => {
  it('mostra le schede con il loro numero, «—» quando non si sa', async () => {
    const { fixture } = await render();

    expect(tabs(fixture).map((tab) => text(tab))).toEqual([
      'Elenco —',
      'Problemi 73',
      'Conflitti 0',
      'Non aggiunte 14',
    ]);
    expect(tabs(fixture)[0]?.querySelector('.count')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('con un nome per gli schermi stretti scrive tutti e due: il CSS ne mostra uno (D-101)', async () => {
    const { fixture } = await render();
    fixture.componentRef.setInput('tabs', [
      { id: 'non-aggiunte', label: 'Non aggiunte', compactLabel: 'Escluse', count: 14 },
    ]);
    await fixture.whenStable();
    const [tab] = tabs(fixture);

    expect(tab?.querySelector('.label-wide')?.textContent).toBe('Non aggiunte');
    expect(tab?.querySelector('.label-compact')?.textContent).toBe('Escluse');
    expect(tab?.querySelector('.count')?.textContent?.trim()).toBe('14');
  });

  it('dice quale è aperta e quale pannello comanda; Tab raggiunge solo quella', async () => {
    const { fixture } = await render('conflitti');
    const state = tabs(fixture).map((tab) => [
      tab.id,
      tab.getAttribute('aria-controls'),
      tab.getAttribute('aria-selected'),
      tab.tabIndex,
    ]);

    expect(state).toEqual([
      ['mod-tab-elenco', 'mod-panel-elenco', 'false', -1],
      ['mod-tab-problemi', 'mod-panel-problemi', 'false', -1],
      ['mod-tab-conflitti', 'mod-panel-conflitti', 'true', 0],
      ['mod-tab-non-aggiunte', 'mod-panel-non-aggiunte', 'false', -1],
    ]);
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="tablist"]')).not.toBeNull();
  });

  it('un clic chiede di aprire la scheda', async () => {
    const { fixture, chosen } = await render();
    tabs(fixture)[1]?.click();

    expect(chosen).toEqual(['problemi']);
  });

  it.each([
    ['ArrowRight', 0, 'problemi'],
    ['ArrowLeft', 0, 'non-aggiunte'],
    ['ArrowRight', 3, 'elenco'],
    ['End', 1, 'non-aggiunte'],
    ['Home', 2, 'elenco'],
  ] as const)('%s dalla scheda %i apre «%s» e ci porta il focus', async (key, from, expected) => {
    const { fixture, chosen } = await render();
    // Il focus funziona solo su elementi nel documento
    document.body.appendChild(fixture.nativeElement as HTMLElement);

    const event = press(tabs(fixture)[from], key);

    expect(chosen).toEqual([expected]);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement?.id).toBe(`mod-tab-${expected}`);
    (fixture.nativeElement as HTMLElement).remove();
  });

  it('gli altri tasti fanno il loro solito lavoro', async () => {
    const { fixture, chosen } = await render();
    const event = press(tabs(fixture)[0], 'ArrowDown');

    expect(chosen).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
  });

  it('durante il passaggio muove una barra sola e poi torna quella della scheda aperta (D-103)', async () => {
    const { fixture } = await render();
    const host = fixture.nativeElement as HTMLElement;
    const bar = host.querySelector('[role="tablist"]') as HTMLElement;
    const indicator = host.querySelector('.indicator') as HTMLElement;
    // jsdom non impagina: si danno le misure di nome e numero delle prime due schede
    const boxes = [
      [10, 50],
      [110, 170],
    ];
    boxes.forEach(([left, right], index) => {
      const content = tabs(fixture)[index]?.querySelector('.content') as HTMLElement;
      content.getBoundingClientRect = () => ({ left, right }) as DOMRect;
    });
    expect(indicator.hidden).toBe(true);

    fixture.componentInstance.showMotion({ from: 'elenco', to: 'problemi', progress: 0 });
    expect(indicator.hidden).toBe(false);
    expect(bar.classList).toContain('moving');
    expect([indicator.style.left, indicator.style.width]).toEqual(['10px', '40px']);

    fixture.componentInstance.showMotion(null);
    expect(indicator.hidden).toBe(true);
    expect(bar.classList).not.toContain('moving');
  });
});
