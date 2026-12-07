import { signal, type WritableSignal } from '@angular/core';
import { vi, type Mock } from 'vitest';
import { CommandStore, type CommandDialogState, type PendingCommand } from './command-store';

/**
 * CommandStore finto per i test dei componenti: i signal si impostano a mano e i metodi sono spie, così
 * nessuna richiesta parte davvero. Usato solo dai file *.spec.ts.
 */
export interface FakeCommandStore {
  readonly dialog: WritableSignal<CommandDialogState | null>;
  readonly cooldownSec: WritableSignal<number>;
  readonly holding: WritableSignal<boolean>;
  readonly pending: WritableSignal<PendingCommand | null>;
  readonly observeState: Mock;
  readonly ask: Mock;
  readonly confirm: Mock;
  readonly dismiss: Mock;
}

export function fakeCommandStore(): FakeCommandStore {
  return {
    dialog: signal<CommandDialogState | null>(null),
    cooldownSec: signal(0),
    holding: signal(false),
    pending: signal<PendingCommand | null>(null),
    observeState: vi.fn(),
    ask: vi.fn(),
    confirm: vi.fn(),
    dismiss: vi.fn(),
  };
}

/** Provider da mettere in `TestBed.configureTestingModule({ providers })`. */
export function provideFakeCommandStore(store: FakeCommandStore): {
  provide: typeof CommandStore;
  useValue: FakeCommandStore;
} {
  return { provide: CommandStore, useValue: store };
}
