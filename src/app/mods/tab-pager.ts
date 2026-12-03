import {
  DOCUMENT,
  DestroyRef,
  Directive,
  ElementRef,
  inject,
  input,
  output,
  type AfterViewInit,
  type OnChanges,
} from '@angular/core';
import { prefersReducedMotion } from '../core/motion';
import type { ModsTab } from './mod-tabs';
import {
  DRAG_START_PX,
  EDGE_RESISTANCE,
  SLIDE_MS,
  emphasized,
  lerp,
  shouldCommit,
  type TabMotion,
} from './tab-motion';

// Passaggio tra due sezioni; gli scostamenti tengono ferma in verticale quella che si sta guardando
interface Move {
  readonly from: ModsTab;
  readonly to: ModsTab;
  offsetFrom: number;
  offsetTo: number;
}

interface Drag {
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
  active: boolean;
  /** `null` oltre la prima e l'ultima scheda. */
  to: ModsTab | null;
  progress: number;
  /** Ultime posizioni del dito, come [x, istante], per la velocità al rilascio. */
  trail: (readonly [number, number])[];
}

// Un campo in cui si sta scrivendo: lì il dito sposta il cursore
const TEXT_FIELD = 'input:not([type="radio"], [type="checkbox"]), textarea';

/**
 * Le sezioni delle schede (`role="tabpanel"` con `id="mod-panel-x"`, figlie dirette) scorrono affiancate
 * (D-103). Se ne vede una sola; quando cambia la scheda scelta le due scorrono insieme e la nuova si legge
 * dall'inizio (D-100). Col dito o con la penna il contenuto segue il tocco: `swiped` dice la scheda scelta
 * così, `moved` dove si trova il passaggio, per la barra delle schede. Col mouse non si trascina. Con
 * «Riduci movimento» la sezione cambia subito.
 */
@Directive({ selector: '[appTabPager]' })
export class TabPager implements OnChanges, AfterViewInit {
  readonly selected = input.required<ModsTab>({ alias: 'appTabPager' });
  readonly order = input.required<readonly ModsTab[]>();
  readonly swiped = output<ModsTab>();
  readonly moved = output<TabMotion<ModsTab> | null>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly view = inject(DOCUMENT).defaultView;
  private readonly destroyRef = inject(DestroyRef);

  // La sezione a riposo o, durante un passaggio confermato, quella di arrivo
  private shown: ModsTab | undefined;
  private move: Move | null = null;
  private drag: Drag | null = null;
  private frame: number | undefined;

  constructor() {
    // Ascoltatori diretti: seguendo il dito non serve rifare il controllo di Angular a ogni pixel
    this.listen(this.host, 'pointerdown', (event) => this.onDown(event as PointerEvent));
    this.listen(this.host, 'pointermove', (event) => this.onMove(event as PointerEvent));
    this.listen(this.host, 'pointerup', (event) => this.onUp(event as PointerEvent));
    this.listen(this.host, 'pointercancel', (event) => this.onUp(event as PointerEvent));
    // Con la pagina ingrandita il dito deve poterla spostare anche di lato (P-08)
    const viewport = this.view?.visualViewport;
    if (viewport) {
      this.listen(viewport, 'resize', () =>
        this.host.classList.toggle('zoomed', viewport.scale > 1.01),
      );
    }
    this.destroyRef.onDestroy(() => this.stop());
  }

  ngAfterViewInit(): void {
    this.shown = this.selected();
    this.rest();
  }

  ngOnChanges(): void {
    const next = this.selected();
    // Prima della vista non c'è nulla da muovere; dopo uno scorrimento col dito la sezione è già quella
    if (this.shown === undefined || next === this.shown) return;
    this.drag = null;
    this.rest();
    const from = this.shown;
    this.shown = next;
    const scrolled = this.scrollToTop();
    if (this.isReduced()) {
      this.rest();
      return;
    }
    this.move = { from, to: next, offsetFrom: -scrolled, offsetTo: 0 };
    this.animate(0, 1);
  }

  private onDown(event: PointerEvent): void {
    if (event.pointerType === 'mouse' || !event.isPrimary) return;
    if ((this.view?.visualViewport?.scale ?? 1) > 1.01) return;
    const target = event.target as Element;
    if (target === target.ownerDocument.activeElement && target.matches(TEXT_FIELD)) return;
    // Un passaggio ancora in corso arriva subito in fondo
    this.rest();
    this.drag = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      active: false,
      to: null,
      progress: 0,
      trail: [[event.clientX, event.timeStamp]],
    };
  }

  private onMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId || this.shown === undefined) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.active) {
      // Si decide dopo qualche pixel: in verticale scorre la pagina, in orizzontale si cambia scheda
      if (Math.abs(dx) > DRAG_START_PX && Math.abs(dx) > Math.abs(dy) * 1.2) {
        drag.active = true;
        this.host.setPointerCapture?.(event.pointerId);
      } else {
        if (Math.abs(dy) > DRAG_START_PX) this.drag = null;
        return;
      }
    }
    drag.trail = [...drag.trail.slice(-4), [event.clientX, event.timeStamp]];
    const to = this.order()[this.order().indexOf(this.shown) + (dx < 0 ? 1 : -1)] ?? null;
    if (to !== drag.to) this.rest();
    drag.to = to;
    drag.progress = to === null ? 0 : Math.min(1, Math.abs(dx) / (this.host.clientWidth || 1));
    if (this.isReduced()) return;
    if (to === null) {
      this.host.classList.add('sliding');
      this.place(this.shown, `translate3d(${dx * EDGE_RESISTANCE}px, 0, 0)`);
      return;
    }
    // La sezione nuova si mostra dall'inizio anche se la pagina è scorsa
    this.move ??= { from: this.shown, to, offsetFrom: 0, offsetTo: this.view?.scrollY ?? 0 };
    this.render(drag.progress);
  }

  private onUp(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    this.drag = null;
    if (!drag.active) return;
    if (drag.to === null) {
      this.springBack();
      return;
    }
    const first = drag.trail[0];
    const last = drag.trail.at(-1);
    let speed = 0;
    // Se il dito si è fermato prima di alzarsi, non è un colpo veloce
    if (first && last && event.timeStamp - last[1] <= 80) {
      // Verso una scheda a destra il dito va a sinistra, e al contrario
      speed = (-(last[0] - first[0]) / Math.max(1, last[1] - first[1])) * this.side(drag.to);
    }
    const commit = event.type === 'pointerup' && shouldCommit(drag.progress, speed);
    if (commit) {
      this.shown = drag.to;
      const scrolled = this.scrollToTop();
      if (this.move) {
        this.move.offsetFrom = -scrolled;
        this.move.offsetTo = 0;
      }
      this.swiped.emit(drag.to);
    }
    if (this.move) this.animate(drag.progress, commit ? 1 : 0);
    else this.rest();
  }

  // 1 se `tab` sta a destra di `from`, altrimenti -1
  private side(tab: ModsTab, from: ModsTab | undefined = this.shown): number {
    return this.order().indexOf(tab) > this.order().indexOf(from ?? tab) ? 1 : -1;
  }

  private animate(start: number, goal: number): void {
    let first: number | undefined;
    const step = (now: number): void => {
      first ??= now;
      const time = Math.min(1, (now - first) / SLIDE_MS);
      if (time === 1) {
        this.rest();
        return;
      }
      this.render(lerp(start, goal, emphasized(time)));
      this.frame = this.view?.requestAnimationFrame(step);
    };
    this.render(start);
    this.frame = this.view?.requestAnimationFrame(step);
  }

  private render(progress: number): void {
    const move = this.move;
    if (!move) return;
    const side = this.side(move.to, move.from);
    this.host.classList.add('sliding');
    this.place(move.from, slide(-side * progress, move.offsetFrom));
    this.place(move.to, slide(side * (1 - progress), move.offsetTo));
    this.moved.emit({ from: move.from, to: move.to, progress });
  }

  // Mostra una sezione spostata; quella che non è la scelta non si può usare mentre passa
  private place(tab: ModsTab, transform: string): void {
    const panel = this.panel(tab);
    if (!panel) return;
    panel.hidden = false;
    panel.toggleAttribute('inert', tab !== this.shown);
    panel.style.transform = transform;
  }

  private springBack(): void {
    const panel = this.shown === undefined ? null : this.panel(this.shown);
    if (!panel || !panel.style.transform) return;
    panel.style.transition = 'transform var(--motion-short4) var(--ease-emphasized)';
    panel.style.transform = '';
  }

  /** Ferma tutto: si vede solo la sezione scelta, al suo posto. */
  private rest(): void {
    this.stop();
    for (const tab of this.order()) {
      const panel = this.panel(tab);
      if (!panel) continue;
      panel.hidden = tab !== this.shown;
      panel.removeAttribute('inert');
      panel.style.transform = '';
      panel.style.transition = '';
    }
    this.host.classList.remove('sliding');
    if (this.move) {
      this.move = null;
      this.moved.emit(null);
    }
  }

  private stop(): void {
    if (this.frame !== undefined) this.view?.cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }

  /** Porta la pagina in cima e dice di quanto era scorsa. */
  private scrollToTop(): number {
    const scrolled = this.view?.scrollY ?? 0;
    if (scrolled > 0) this.view?.scrollTo({ top: 0 });
    return Math.max(0, scrolled);
  }

  private panel(tab: ModsTab): HTMLElement | null {
    return this.host.querySelector<HTMLElement>(`:scope > #mod-panel-${tab}`);
  }

  private isReduced(): boolean {
    return prefersReducedMotion(this.view);
  }

  private listen(target: EventTarget, type: string, handler: (event: Event) => void): void {
    target.addEventListener(type, handler, { passive: true });
    this.destroyRef.onDestroy(() => target.removeEventListener(type, handler));
  }
}

// Spostamento di una sezione: `pages` è in sezioni (con lo spazio tra l'una e l'altra), `y` in pixel
function slide(pages: number, y: number): string {
  return `translate3d(calc(${pages * 100}% + ${pages} * var(--pager-gap, 0px)), ${y}px, 0)`;
}
