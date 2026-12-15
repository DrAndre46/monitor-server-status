import { signal, type WritableSignal } from '@angular/core';
import { vi, type Mock } from 'vitest';
import type { ModHubCatalogResponse, ModHubEntry } from '../../../shared/api-types';
import type { ModHubInput } from '../../../shared/commands';
import { ModHubStore, type HubDialogState } from './modhub-store';

/**
 * ModHubStore finto per i test dei componenti: i signal si impostano a mano e i metodi sono spie, così nessuna
 * richiesta parte davvero. Usato solo dai file *.spec.ts.
 */
export interface FakeModHubStore {
  readonly catalog: WritableSignal<ModHubCatalogResponse | null>;
  readonly loading: WritableSignal<boolean>;
  readonly error: WritableSignal<string | null>;
  readonly dialog: WritableSignal<HubDialogState | null>;
  readonly linkText: WritableSignal<string>;
  readonly linkInput: WritableSignal<ModHubInput>;
  readonly category: WritableSignal<number>;
  readonly elapsedSec: WritableSignal<number>;
  readonly installedFiles: WritableSignal<ReadonlySet<string>>;
  readonly hasPrevious: WritableSignal<boolean>;
  readonly hasNext: WritableSignal<boolean>;
  readonly openCatalog: Mock;
  readonly reloadCatalog: Mock;
  readonly chooseCategory: Mock;
  readonly nextPage: Mock;
  readonly previousPage: Mock;
  readonly askEntry: Mock;
  readonly askLink: Mock;
  readonly setLinkText: Mock;
  readonly confirm: Mock;
  readonly dismiss: Mock;
  readonly stopWaiting: Mock;
  readonly refreshList: Mock;
}

export function fakeModHubStore(): FakeModHubStore {
  return {
    catalog: signal<ModHubCatalogResponse | null>(null),
    loading: signal(false),
    error: signal<string | null>(null),
    dialog: signal<HubDialogState | null>(null),
    linkText: signal(''),
    linkInput: signal<ModHubInput>({ ok: false, problem: 'EMPTY' }),
    category: signal(1),
    elapsedSec: signal(0),
    installedFiles: signal<ReadonlySet<string>>(new Set()),
    hasPrevious: signal(false),
    hasNext: signal(false),
    openCatalog: vi.fn(),
    reloadCatalog: vi.fn(),
    chooseCategory: vi.fn(),
    nextPage: vi.fn(),
    previousPage: vi.fn(),
    askEntry: vi.fn(),
    askLink: vi.fn(),
    setLinkText: vi.fn(),
    confirm: vi.fn(),
    dismiss: vi.fn(),
    stopWaiting: vi.fn(),
    refreshList: vi.fn(),
  };
}

/** Provider da mettere in `TestBed.configureTestingModule({ providers })`. */
export function provideFakeModHubStore(store: FakeModHubStore): {
  provide: typeof ModHubStore;
  useValue: FakeModHubStore;
} {
  return { provide: ModHubStore, useValue: store };
}

/** Una mod del catalogo per i test: ogni campo si cambia con `overrides`. Nessun dato vero di GIANTS. */
export function hubEntry(id: string, overrides: Partial<ModHubEntry> = {}): ModHubEntry {
  return {
    id,
    file: `FS25_Finta${id}.zip`,
    title: `Mod finta ${id}`,
    version: '1.0.0.0',
    author: 'Autore finto',
    size: '16.07 MB',
    deps: [],
    ...overrides,
  };
}

/** Una pagina del catalogo per i test (250 mod per pagina come GIANTS, ma qui bastano quelle date). */
export function hubCatalog(
  entries: readonly ModHubEntry[],
  overrides: Partial<ModHubCatalogResponse> = {},
): ModHubCatalogResponse {
  return {
    checkedAt: new Date(2026, 11, 15, 10, 0).toISOString(),
    category: 1,
    page: 1,
    from: 1,
    to: entries.length,
    total: entries.length,
    categories: [
      { id: 1, label: 'All' },
      { id: 5, label: 'Latest' },
      { id: 10, label: 'Map (Europe)' },
    ],
    entries: [...entries],
    installedFiles: [],
    ...overrides,
  };
}
