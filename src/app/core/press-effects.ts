import { prefersReducedMotion } from './motion';

/** Quanto resta almeno «premuto» un pulsante, così la forma e il rimbalzo si vedono anche con un tocco rapido. */
export const PRESSED_MS = 160;

/**
 * Effetti al tocco di tutti i pulsanti `.btn` (D-94): un'onda che parte dal punto premuto (A) e la classe
 * `pressed`, che squadra il pulsante (H). Un solo ascoltatore sul documento: le pagine non cambiano.
 * Restituisce la funzione che lo toglie.
 */
export function installPressEffects(document: Document): () => void {
  const onPointerDown = (event: Event): void => press(event as MouseEvent, document);
  document.addEventListener('pointerdown', onPointerDown, { passive: true });
  return () => document.removeEventListener('pointerdown', onPointerDown);
}

function press(event: MouseEvent, document: Document): void {
  const target = event.target as Element | null;
  const button = target?.closest?.<HTMLElement>('.btn');
  if (!button || isOff(button) || prefersReducedMotion(document.defaultView)) return;
  addRipple(button, event.clientX, event.clientY);
  button.classList.add('pressed');
  setTimeout(() => button.classList.remove('pressed'), PRESSED_MS);
}

// Spento in tutti e due i modi usati nel sito (D-89)
function isOff(button: HTMLElement): boolean {
  return button.matches(':disabled, [aria-disabled="true"]');
}

// Il contenitore taglia l'onda alla forma del pulsante, senza nascondere l'area di tocco che sporge
function addRipple(button: HTMLElement, x: number, y: number): void {
  const box = button.getBoundingClientRect();
  const size = Math.hypot(box.width, box.height) * 2;
  const holder = button.ownerDocument.createElement('span');
  holder.className = 'ripple-box';
  holder.setAttribute('aria-hidden', 'true');
  const wave = button.ownerDocument.createElement('span');
  wave.className = 'ripple';
  wave.style.width = `${size}px`;
  wave.style.height = `${size}px`;
  wave.style.left = `${x - box.left - size / 2}px`;
  wave.style.top = `${y - box.top - size / 2}px`;
  wave.addEventListener('animationend', () => holder.remove());
  holder.append(wave);
  button.append(holder);
}
