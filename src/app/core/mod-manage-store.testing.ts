import { signal, type WritableSignal } from '@angular/core';
import { vi, type Mock } from 'vitest';
import type { InstalledMod } from '../../../shared/api-types';
import { ModManageStore, type InstalledList, type ManageDialogState } from './mod-manage-store';
import type { UploadDialogState } from './mod-upload-flow';

/**
 * ModManageStore finto per i test dei componenti: i signal si impostano a mano e i metodi sono spie, così
 * nessuna richiesta parte davvero. Usato solo dai file *.spec.ts.
 */
export interface FakeModManageStore {
  readonly managing: WritableSignal<boolean>;
  readonly list: WritableSignal<InstalledList | null>;
  readonly loading: WritableSignal<boolean>;
  readonly error: WritableSignal<string | null>;
  readonly selected: WritableSignal<readonly string[]>;
  readonly selectedMods: WritableSignal<readonly InstalledMod[]>;
  readonly toActivate: WritableSignal<readonly InstalledMod[]>;
  readonly toDeactivate: WritableSignal<readonly InstalledMod[]>;
  readonly dialog: WritableSignal<ManageDialogState | null>;
  readonly sending: WritableSignal<boolean>;
  readonly upload: WritableSignal<UploadDialogState | null>;
  readonly uploading: WritableSignal<boolean>;
  readonly sendingSec: WritableSignal<number>;
  readonly cooldownSec: WritableSignal<number>;
  readonly changes: WritableSignal<number>;
  readonly open: Mock;
  readonly close: Mock;
  readonly load: Mock;
  readonly toggle: Mock;
  readonly clearSelection: Mock;
  readonly ask: Mock;
  readonly confirm: Mock;
  readonly dismiss: Mock;
  readonly pickUpload: Mock;
  readonly confirmUpload: Mock;
  readonly dismissUpload: Mock;
}

export function fakeModManageStore(): FakeModManageStore {
  return {
    managing: signal(false),
    list: signal<InstalledList | null>(null),
    loading: signal(false),
    error: signal<string | null>(null),
    selected: signal<readonly string[]>([]),
    selectedMods: signal<readonly InstalledMod[]>([]),
    toActivate: signal<readonly InstalledMod[]>([]),
    toDeactivate: signal<readonly InstalledMod[]>([]),
    dialog: signal<ManageDialogState | null>(null),
    sending: signal(false),
    upload: signal<UploadDialogState | null>(null),
    uploading: signal(false),
    sendingSec: signal(0),
    cooldownSec: signal(0),
    changes: signal(0),
    open: vi.fn(),
    close: vi.fn(),
    load: vi.fn(),
    toggle: vi.fn(),
    clearSelection: vi.fn(),
    ask: vi.fn(),
    confirm: vi.fn(),
    dismiss: vi.fn(),
    pickUpload: vi.fn(),
    confirmUpload: vi.fn(),
    dismissUpload: vi.fn(),
  };
}

/** Provider da mettere in `TestBed.configureTestingModule({ providers })`. */
export function provideFakeModManageStore(store: FakeModManageStore): {
  provide: typeof ModManageStore;
  useValue: FakeModManageStore;
} {
  return { provide: ModManageStore, useValue: store };
}

/** Una mod di GIANTS per i test: ogni campo si cambia con `overrides`. Nessun dato vero del server. */
export function installedMod(file: string, overrides: Partial<InstalledMod> = {}): InstalledMod {
  return {
    file,
    title: `Titolo di ${file}`,
    version: '1.0.0.0',
    author: 'Autore finto',
    size: '1.50 MB',
    active: true,
    modHub: true,
    issues: 0,
    neededBy: null,
    ...overrides,
  };
}
