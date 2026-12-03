import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COUNT_UP_MS, CountUp, FRAME_CLOCK, type FrameClock } from './count-up';

// Orologio e fotogrammi finti: il test decide quando il browser ne disegna uno
const frames: ((now: number) => void)[] = [];
const clock: FrameClock = {
  now: () => 0,
  request: (step) => frames.push(step),
  cancel: () => undefined,
};

function fakeMotion(reduce: boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: reduce }),
  });
}

async function render(value: string): Promise<ComponentFixture<CountUp>> {
  const fixture = TestBed.createComponent(CountUp);
  fixture.componentRef.setInput('value', value);
  await fixture.whenStable();
  return fixture;
}

async function drawAt(fixture: ComponentFixture<CountUp>, time: number): Promise<string> {
  frames.shift()?.(time);
  await fixture.whenStable();
  return text(fixture);
}

function text(fixture: ComponentFixture<CountUp>): string {
  return (fixture.nativeElement as HTMLElement).textContent?.trim() ?? '';
}

describe('CountUp', () => {
  beforeEach(() => {
    frames.length = 0;
    TestBed.configureTestingModule({ providers: [{ provide: FRAME_CLOCK, useValue: clock }] });
  });

  afterEach(() => Reflect.deleteProperty(window, 'matchMedia'));

  it('sale da zero fino al valore, e poi dal valore precedente', async () => {
    fakeMotion(false);
    const fixture = await render('981');
    expect(text(fixture)).toBe('0');

    const half = Number(await drawAt(fixture, COUNT_UP_MS / 2));
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(981);
    expect(await drawAt(fixture, COUNT_UP_MS)).toBe('981');
    expect(frames).toHaveLength(0);

    fixture.componentRef.setInput('value', '990');
    await fixture.whenStable();
    expect(text(fixture)).toBe('981');
  });

  it('di un testo come «3 / 10» fa salire solo il primo numero', async () => {
    fakeMotion(false);
    const fixture = await render('3 / 10');

    expect(text(fixture)).toBe('0 / 10');
    expect(await drawAt(fixture, COUNT_UP_MS)).toBe('3 / 10');
  });

  it('un testo senza numero davanti compare subito', async () => {
    fakeMotion(false);
    const fixture = await render('—');

    expect(text(fixture)).toBe('—');
    expect(frames).toHaveLength(0);
  });

  it('con «Riduci movimento» mostra subito il valore', async () => {
    fakeMotion(true);
    const fixture = await render('981');

    expect(text(fixture)).toBe('981');
    expect(frames).toHaveLength(0);
  });
});
