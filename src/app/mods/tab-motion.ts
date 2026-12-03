/** Conti dello scorrimento tra le schede (D-103): niente DOM, così si provano da soli. */

/** Durata del passaggio da una scheda all'altra. */
export const SLIDE_MS = 400;
/** Quanto si muove il dito prima di decidere se sta cambiando scheda o scorrendo la pagina. */
export const DRAG_START_PX = 8;
/** Oltre la prima e l'ultima scheda il contenuto segue il dito solo in parte. */
export const EDGE_RESISTANCE = 0.2;

// Un colpo veloce (px per ms) cambia scheda dopo poco; da fermo serve oltre un terzo della larghezza
const FLICK_SPEED = 0.4;
const FLICK_MIN_PROGRESS = 0.03;
const COMMIT_PROGRESS = 0.35;

/** Passaggio in corso: `progress` va da 0 (scheda `from`) a 1 (scheda `to`). */
export interface TabMotion<T> {
  readonly from: T;
  readonly to: T;
  readonly progress: number;
}

export interface Span {
  readonly left: number;
  readonly right: number;
}

const clamp = (value: number): number => Math.min(1, Math.max(0, value));

export const lerp = (from: number, to: number, t: number): number => from + (to - from) * t;

// Un punto della curva di Bézier con estremi 0 e 1 e punti di controllo a e b
const bezier = (t: number, a: number, b: number): number =>
  3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;

/** La curva «emphasized» di Material 3, cubic-bezier(0.2, 0, 0, 1), come `--ease-emphasized`. */
export function emphasized(x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let low = 0;
  let high = 1;
  let t = x;
  // Si cerca per bisezione il punto della curva con quella x
  for (let step = 0; step < 24; step++) {
    t = (low + high) / 2;
    if (bezier(t, 0.2, 0) < x) low = t;
    else high = t;
  }
  return bezier(t, 0, 1);
}

/**
 * La barra elastica delle schede di Material: il bordo nella direzione del movimento parte svelto, quello
 * dietro lo raggiunge, così la barra si allunga e si ricompone.
 */
export function elasticSpan(from: Span, to: Span, progress: number): Span {
  const t = clamp(progress);
  const fast = Math.sin((t * Math.PI) / 2);
  const late = 1 - Math.cos((t * Math.PI) / 2);
  const forward = to.left > from.left;
  return {
    left: lerp(from.left, to.left, forward ? late : fast),
    right: lerp(from.right, to.right, forward ? fast : late),
  };
}

/** Al rilascio: `speed` è in px per ms, positiva verso la scheda nuova e negativa se si torna indietro. */
export function shouldCommit(progress: number, speed: number): boolean {
  if (speed > FLICK_SPEED) return progress > FLICK_MIN_PROGRESS;
  return progress > COMMIT_PROGRESS && speed > -FLICK_SPEED;
}
