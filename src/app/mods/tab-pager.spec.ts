import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TAB_ORDER, type ModsTab } from './mod-tabs';
import type { TabMotion } from './tab-motion';
import { TabPager } from './tab-pager';

@Component({
  imports: [TabPager],
  template: `<div
    [appTabPager]="tab()"
    [order]="order"
    (swiped)="choose($event)"
    (moved)="motions.push($event)"
  >
    <div id="mod-panel-elenco" role="tabpanel"><input id="campo" /></div>
    <div id="mod-panel-problemi" role="tabpanel"></div>
    <div id="mod-panel-conflitti" role="tabpanel"></div>
    <div id="mod-panel-non-aggiunte" role="tabpanel"></div>
  </div>`,
})
class Host {
  readonly order = TAB_ORDER;
  readonly tab = signal<ModsTab>('elenco');
  readonly swiped: ModsTab[] = [];
  readonly motions: (TabMotion<ModsTab> | null)[] = [];

  choose(tab: ModsTab): void {
    this.swiped.push(tab);
    this.tab.set(tab);
  }
}

describe('TabPager (D-103)', () => {
  // Fotogrammi in attesa: anche Angular usa requestAnimationFrame, quindi ognuno ha il suo numero
  let frames: Map<number, FrameRequestCallback>;
  let lastFrame = 0;

  beforeEach(() => {
    frames = new Map();
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.set(++lastFrame, callback);
      return lastFrame;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      frames.delete(id);
    });
    allowMotion(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(window, 'matchMedia');
    Reflect.deleteProperty(window, 'scrollY');
  });

  // jsdom non ha matchMedia: senza, il codice non anima (D-94)
  function allowMotion(allowed: boolean): void {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({ matches: !allowed }),
    });
  }

  // Fa girare i fotogrammi fino a oltre la fine del passaggio
  function finish(): void {
    for (const time of [0, 1000]) {
      const waiting = [...frames.values()];
      frames.clear();
      waiting.forEach((frame) => frame(time));
    }
  }

  async function render(tab: ModsTab = 'elenco'): Promise<ComponentFixture<Host>> {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.tab.set(tab);
    await fixture.whenStable();
    Object.defineProperty(pager(fixture), 'clientWidth', { configurable: true, value: 400 });
    return fixture;
  }

  const pager = (fixture: ComponentFixture<Host>): HTMLElement =>
    (fixture.nativeElement as HTMLElement).firstElementChild as HTMLElement;

  const panel = (fixture: ComponentFixture<Host>, tab: ModsTab): HTMLElement =>
    pager(fixture).querySelector(`#mod-panel-${tab}`) as HTMLElement;

  const visible = (fixture: ComponentFixture<Host>): ModsTab[] =>
    TAB_ORDER.filter((tab) => !panel(fixture, tab).hidden);

  function send(
    target: Element,
    type: string,
    x: number,
    { y = 100, time = 0, pointerType = 'touch' } = {},
  ): void {
    const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
    Object.defineProperties(event, {
      pointerId: { value: 1 },
      isPrimary: { value: true },
      pointerType: { value: pointerType },
      timeStamp: { value: time },
    });
    target.dispatchEvent(event);
  }

  // Un dito che va da `from` a `to` in `ms` millisecondi e poi si alza
  async function swipe(
    fixture: ComponentFixture<Host>,
    from: number,
    to: number,
    { ms = 100, pointerType = 'touch', end = 'pointerup' } = {},
  ): Promise<void> {
    const target = pager(fixture);
    send(target, 'pointerdown', from, { pointerType });
    send(target, 'pointermove', (from + to) / 2, { time: ms / 2, pointerType });
    send(target, 'pointermove', to, { time: ms, pointerType });
    send(target, end, to, { time: ms, pointerType });
    finish();
    await fixture.whenStable();
  }

  it('mostra solo la sezione scelta', async () => {
    expect(visible(await render('conflitti'))).toEqual(['conflitti']);
  });

  it('cambiando scheda le due sezioni scorrono insieme, poi resta la nuova', async () => {
    const fixture = await render();
    fixture.componentInstance.tab.set('problemi');
    await fixture.whenStable();

    expect(visible(fixture)).toEqual(['elenco', 'problemi']);
    expect(panel(fixture, 'elenco').hasAttribute('inert')).toBe(true);
    expect(panel(fixture, 'problemi').hasAttribute('inert')).toBe(false);
    expect(panel(fixture, 'problemi').style.transform).toContain('100%');
    expect(fixture.componentInstance.motions.at(-1)).toEqual({
      from: 'elenco',
      to: 'problemi',
      progress: 0,
    });

    finish();

    expect(visible(fixture)).toEqual(['problemi']);
    expect(panel(fixture, 'problemi').style.transform).toBe('');
    expect(panel(fixture, 'elenco').hasAttribute('inert')).toBe(false);
    expect(fixture.componentInstance.motions.at(-1)).toBeNull();
  });

  it('da una pagina scorsa torna in cima e la sezione che esce resta dov’era', async () => {
    const fixture = await render();
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 300 });

    fixture.componentInstance.tab.set('problemi');
    await fixture.whenStable();

    expect(scrollTo).toHaveBeenCalledExactlyOnceWith({ top: 0 });
    expect(panel(fixture, 'elenco').style.transform).toContain('-300px');
    expect(panel(fixture, 'problemi').style.transform).toContain(', 0px');
  });

  it('con «Riduci movimento» la sezione cambia subito', async () => {
    allowMotion(false);
    const fixture = await render();
    fixture.componentInstance.tab.set('non-aggiunte');
    await fixture.whenStable();

    expect(visible(fixture)).toEqual(['non-aggiunte']);
    expect(panel(fixture, 'non-aggiunte').style.transform).toBe('');
  });

  it('col dito verso sinistra si va alla scheda dopo, verso destra a quella prima', async () => {
    const fixture = await render('problemi');

    await swipe(fixture, 300, 100);
    expect(fixture.componentInstance.swiped).toEqual(['conflitti']);
    expect(visible(fixture)).toEqual(['conflitti']);

    await swipe(fixture, 100, 300);
    expect(fixture.componentInstance.swiped).toEqual(['conflitti', 'problemi']);
    expect(visible(fixture)).toEqual(['problemi']);
  });

  it('mentre si trascina le due sezioni seguono il dito', async () => {
    const fixture = await render();
    send(pager(fixture), 'pointerdown', 300);
    send(pager(fixture), 'pointermove', 200, { time: 100 });

    expect(visible(fixture)).toEqual(['elenco', 'problemi']);
    expect(panel(fixture, 'elenco').style.transform).toContain('calc(-25%');
    expect(panel(fixture, 'problemi').style.transform).toContain('calc(75%');
    expect(fixture.componentInstance.motions.at(-1)?.progress).toBe(0.25);
  });

  it('poco e piano non cambia scheda, un colpo veloce sì', async () => {
    const fixture = await render();

    await swipe(fixture, 300, 220, { ms: 1000 });
    expect(fixture.componentInstance.swiped).toEqual([]);
    expect(visible(fixture)).toEqual(['elenco']);

    await swipe(fixture, 300, 220, { ms: 60 });
    expect(fixture.componentInstance.swiped).toEqual(['problemi']);
  });

  it.each([
    ['col mouse', 300, 50, { pointerType: 'mouse' }],
    ['se il sistema annulla il tocco', 300, 50, { end: 'pointercancel' }],
    ['oltre la prima scheda', 100, 350, {}],
  ])('non cambia scheda %s', async (_case, from, to, options) => {
    const fixture = await render();
    await swipe(fixture, from, to, options);

    expect(fixture.componentInstance.swiped).toEqual([]);
    expect(visible(fixture)).toEqual(['elenco']);
  });

  it('scorrendo in verticale lascia fare alla pagina', async () => {
    const fixture = await render();
    const target = pager(fixture);
    send(target, 'pointerdown', 300);
    send(target, 'pointermove', 295, { y: 160 });
    send(target, 'pointermove', 100, { y: 220 });
    send(target, 'pointerup', 100, { y: 220 });

    expect(fixture.componentInstance.swiped).toEqual([]);
    expect(visible(fixture)).toEqual(['elenco']);
  });

  it('nel campo in cui si sta scrivendo il dito sposta il cursore', async () => {
    const fixture = await render();
    document.body.appendChild(fixture.nativeElement as HTMLElement);
    const field = pager(fixture).querySelector('#campo') as HTMLInputElement;
    field.focus();
    send(field, 'pointerdown', 300);
    send(field, 'pointermove', 100);
    send(field, 'pointerup', 100);

    expect(fixture.componentInstance.swiped).toEqual([]);
    (fixture.nativeElement as HTMLElement).remove();
  });

  it('con «Riduci movimento» il dito cambia scheda senza trascinare nulla', async () => {
    allowMotion(false);
    const fixture = await render();
    send(pager(fixture), 'pointerdown', 300);
    send(pager(fixture), 'pointermove', 100, { time: 100 });
    expect(visible(fixture)).toEqual(['elenco']);

    send(pager(fixture), 'pointerup', 100, { time: 100 });
    await fixture.whenStable();
    expect(visible(fixture)).toEqual(['problemi']);
  });
});
