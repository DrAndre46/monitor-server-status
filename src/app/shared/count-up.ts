import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  DestroyRef,
  InjectionToken,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { prefersReducedMotion } from '../core/motion';

/** Durata della salita di un numero. */
export const COUNT_UP_MS = 900;

/** Orologio e fotogrammi del browser. È un token perché i test li sostituiscono, senza toccare quelli di Angular. */
export interface FrameClock {
  now(): number;
  request(step: (now: number) => void): number;
  cancel(frame: number): void;
}

export const FRAME_CLOCK = new InjectionToken<FrameClock>('FRAME_CLOCK', {
  providedIn: 'root',
  factory: () => {
    const view = inject(DOCUMENT).defaultView as Window;
    return {
      now: () => view.performance.now(),
      request: (step) => view.requestAnimationFrame(step),
      cancel: (frame) => view.cancelAnimationFrame(frame),
    };
  },
});

// Il numero davanti e il resto del testo: in «3 / 10» sale solo il 3
const LEADING_NUMBER = /^(\d+)(.*)$/;

/**
 * Valore di un indicatore che sale fino al numero nuovo, rallentando (G, D-94): da zero la prima volta,
 * poi dal numero precedente. Un testo senza numero davanti, come «—», compare subito, e così tutto se il
 * sistema chiede meno movimento.
 */
@Component({
  selector: 'app-count-up',
  template: '{{ shown() }}',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CountUp {
  readonly value = input.required<string>();

  /** Testo durante la salita; null a salita finita, e allora vale il valore. */
  private readonly climbing = signal<string | null>(null);
  protected readonly shown = computed(() => this.climbing() ?? this.value());

  private readonly view = inject(DOCUMENT).defaultView;
  private readonly clock = inject(FRAME_CLOCK);
  private last = 0;
  private frame = 0;

  constructor() {
    effect(() => {
      const value = this.value();
      untracked(() => this.climbTo(value));
    });
    inject(DestroyRef).onDestroy(() => this.stop());
  }

  private climbTo(value: string): void {
    this.stop();
    const match = LEADING_NUMBER.exec(value);
    const target = match ? Number(match[1]) : 0;
    const from = this.last;
    this.last = target;
    if (!match || target === from || prefersReducedMotion(this.view)) {
      this.climbing.set(null);
      return;
    }
    this.run(from, target, match[2] ?? '');
  }

  private run(from: number, target: number, rest: string): void {
    const start = this.clock.now();
    const step = (now: number): void => {
      const progress = Math.min(1, Math.max(0, (now - start) / COUNT_UP_MS));
      const eased = 1 - (1 - progress) ** 3;
      const current = Math.round(from + (target - from) * eased);
      this.climbing.set(progress < 1 ? `${current}${rest}` : null);
      if (progress < 1) this.frame = this.clock.request(step);
    };
    this.climbing.set(`${from}${rest}`);
    this.frame = this.clock.request(step);
  }

  private stop(): void {
    if (this.frame !== 0) this.clock.cancel(this.frame);
    this.frame = 0;
  }
}
