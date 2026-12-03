import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PRESSED_MS, installPressEffects } from './press-effects';

// jsdom non ha matchMedia: lo si finge, scegliendo se il sistema chiede meno movimento
function fakeMotion(reduce: boolean): void {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: reduce }),
  });
}

function addButton(attributes = ''): HTMLButtonElement {
  document.body.innerHTML = `<button class="btn" ${attributes}><span>Analizza log</span></button>`;
  return document.querySelector('button') as HTMLButtonElement;
}

// Si preme sul testo interno, come fa un dito: il pulsante si trova risalendo
function pressOn(element: Element): void {
  element.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 }));
}

describe('effetti al tocco dei pulsanti', () => {
  let stop: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    fakeMotion(false);
    stop = installPressEffects(document);
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
    Reflect.deleteProperty(window, 'matchMedia');
    document.body.innerHTML = '';
  });

  it('aggiunge l’onda, che sparisce a fine animazione, e tiene il pulsante premuto per un attimo', () => {
    const button = addButton();
    pressOn(button.querySelector('span') as Element);

    const wave = button.querySelector('.ripple-box > .ripple') as HTMLElement;
    expect(wave).not.toBeNull();
    expect(button.querySelector('.ripple-box')?.getAttribute('aria-hidden')).toBe('true');
    expect(button.classList.contains('pressed')).toBe(true);

    wave.dispatchEvent(new Event('animationend'));
    expect(button.querySelector('.ripple-box')).toBeNull();
    vi.advanceTimersByTime(PRESSED_MS);
    expect(button.classList.contains('pressed')).toBe(false);
  });

  it.each(['disabled', 'aria-disabled="true"'])(
    'su un pulsante spento (%s) non fa nulla',
    (off) => {
      const button = addButton(off);
      pressOn(button);

      expect(button.querySelector('.ripple-box')).toBeNull();
      expect(button.classList.contains('pressed')).toBe(false);
    },
  );

  it('con «Riduci movimento» non anima', () => {
    fakeMotion(true);
    const button = addButton();
    pressOn(button);

    expect(button.querySelector('.ripple-box')).toBeNull();
  });

  it('tolto l’ascoltatore, i pulsanti non cambiano più', () => {
    stop();
    const button = addButton();
    pressOn(button);

    expect(button.querySelector('.ripple-box')).toBeNull();
  });
});
