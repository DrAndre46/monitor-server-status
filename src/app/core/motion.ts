/**
 * Vero se il sistema chiede meno movimento: allora il codice non anima nulla (D-94). Senza `matchMedia`
 * (per esempio nei test in jsdom) vale lo stesso, così il risultato compare subito.
 */
export function prefersReducedMotion(view: (Window & typeof globalThis) | null): boolean {
  return view?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
}
