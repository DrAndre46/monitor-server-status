import { NgTemplateOutlet } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TimeoutError, timeout, type Subscription } from 'rxjs';
import type { ModsResponse } from '../../../shared/api-types';
import { AnalysisStore } from '../core/analysis-store';
import { readApiMessage } from '../core/api-error';
import { ModManageStore } from '../core/mod-manage-store';
import { StatusStore } from '../core/status-store';
import { formatTime } from '../shared/format';
import { Panel } from '../shared/panel';
import { ModConflicts } from './mod-conflicts';
import { ModDiscarded } from './mod-discarded';
import { ModIssues } from './mod-issues';
import { ModManage } from './mod-manage';
import { manageAvailability } from './mod-manage-view';
import { ModTable, NO_ANALYSIS } from './mod-table';
import { ModTabs, TAB_ORDER, type ModsTab, type TabItem } from './mod-tabs';
import { issueRows } from './mod-view';
import { TabPager } from './tab-pager';

const MODS_URL = '/api/mods';

/**
 * Oltre questo tempo la richiesta si annulla e conta come un errore (come D-56 per lo stato). 45 s e non 15: a
 * partita ferma il server legge la pagina Mod di GIANTS, circa 5 MB (D-124).
 */
export const MODS_TIMEOUT_MS = 45_000;

const NETWORK_ERROR = 'Impossibile contattare il sito: controlla la connessione.';
const TIMEOUT_ERROR = 'Il sito non ha risposto in tempo.';
const GENERIC_ERROR = 'Elenco delle mod non disponibile.';

// Nell'indirizzo la scheda si chiama `scheda`; senza, o con un valore sconosciuto, è «Elenco» (D-100)
const TAB_PARAM = 'scheda';
const LINKED_TABS: readonly ModsTab[] = ['problemi', 'conflitti', 'non-aggiunte'];

// TimeoutError = annullata dopo 45 s; status 0 = nessuna risposta. Il resto ha il messaggio dell'API
function errorMessage(error: unknown): string {
  if (error instanceof TimeoutError) return TIMEOUT_ERROR;
  if (error instanceof HttpErrorResponse && error.status === 0) return NETWORK_ERROR;
  return readApiMessage(error) ?? GENERIC_ERROR;
}

/**
 * Pagina Mod (R-30…R-33, 02-design.md §9.1) a schede (D-99): la tabella delle mod con ricerca e stato, e le tre
 * liste dell'ultima analisi del log (mod con problemi, possibili conflitti, mod non aggiunte). Senza analisi le
 * tre schede rimandano alla Home. La scheda aperta sta nell'indirizzo (`/mod?scheda=problemi`, D-100): tornando
 * indietro o ricaricando si resta lì, mentre dal menu si apre «Elenco». Le sezioni scorrono affiancate
 * (TabPager, D-103).
 * Nella scheda «Elenco» il pulsante «Gestisci» sostituisce la tabella con la gestione delle mod, letta da GIANTS
 * (T-51, R-45): c'è solo sul sito di produzione e a partita ferma, altrimenti la tabella dice perché non c'è (4A).
 * Chiede `/api/mods` una volta all'apertura, solo con la scheda visibile, senza polling: le mod cambiano
 * solo al riavvio del server (D-77, R-04) o da «Gestisci», e allora si rilegge all'uscita. Le liste leggono l'analisi dallo store e non fanno richieste (D-82).
 */
@Component({
  selector: 'app-mods',
  imports: [
    ModConflicts,
    ModDiscarded,
    ModIssues,
    ModManage,
    ModTable,
    ModTabs,
    NgTemplateOutlet,
    Panel,
    RouterLink,
    TabPager,
  ],
  templateUrl: './mods.html',
  styleUrl: './mods.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Mods {
  private readonly http = inject(HttpClient);
  private readonly document = inject(DOCUMENT);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly mods = signal<ModsResponse | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly loading = signal(false);
  // Ultima analisi del log, fatta dalla Home (T-23): problemi, conflitti, non caricate e scartate vengono da lì (D-77)
  protected readonly analysis = inject(AnalysisStore).analysis;
  protected readonly noAnalysis = NO_ANALYSIS;
  protected readonly manage = inject(ModManageStore);
  private readonly status = inject(StatusStore);

  // «Gestisci» dipende dallo stato del server: ferma e dato fresco, e solo dove i comandi sono accesi (R-45, 4A)
  protected readonly availability = computed(() =>
    manageAvailability(this.status.status(), this.status.isStale()),
  );
  protected readonly order = TAB_ORDER;

  /** «Analisi del log delle 21:08 · log_….txt»: l'ora dell'ultimo dato è sempre in vista (R-05, P-09). */
  protected readonly analyzedLabel = computed(() => {
    const analysis = this.analysis();
    if (analysis === null) return null;
    const time = formatTime(analysis.analyzedAt);
    return `Analisi del log${time === null ? '' : ` delle ${time}`} · ${analysis.file.name}`;
  });

  // L'indirizzo è la fonte della scheda aperta, come il filtro per mod nella pagina Log (D-83)
  private readonly queryParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  protected readonly tab = computed<ModsTab>(() => {
    const value = this.queryParams().get(TAB_PARAM);
    return LINKED_TABS.find((tab) => tab === value) ?? 'elenco';
  });

  // Prima di un'analisi le sue tre schede mostrano 0, con la spiegazione dentro e sotto i filtri (D-95, D-99)
  protected readonly tabs = computed<readonly TabItem[]>(() => {
    const analysis = this.analysis();
    const notAdded = analysis?.mods.reports.filter((report) => report.status !== 'attiva');
    return [
      { id: 'elenco', label: 'Elenco', count: this.mods()?.active.length ?? null },
      { id: 'problemi', label: 'Problemi', count: analysis ? issueRows(analysis).length : 0 },
      { id: 'conflitti', label: 'Conflitti', count: analysis?.conflicts.length ?? 0 },
      {
        id: 'non-aggiunte',
        label: 'Non aggiunte',
        compactLabel: 'Escluse',
        count: notAdded?.length ?? 0,
      },
    ];
  });

  private request: Subscription | undefined;
  // `manage.changes()` all'ultima lettura: se ora è diverso, l'«Elenco» è precedente a un'azione di «Gestisci»
  private changesAtLoad = this.manage.changes();

  constructor() {
    // Pagina aperta in una scheda nascosta: si aspetta che torni visibile (R-04)
    const onVisibilityChange = (): void => {
      if (!this.isVisible()) return;
      this.document.removeEventListener('visibilitychange', onVisibilityChange);
      this.load();
    };
    inject(DestroyRef).onDestroy(() => {
      this.document.removeEventListener('visibilitychange', onVisibilityChange);
      // Uscendo dalla pagina la risposta non serve più a nessuno
      this.request?.unsubscribe();
    });
    if (this.isVisible()) this.load();
    else this.document.addEventListener('visibilitychange', onVisibilityChange);

    // Uscita da «Gestisci» dopo un'azione: l'«Elenco» si rilegge. Se una lettura è già in corso, si aspetta che finisca
    effect(() => {
      const outdated = this.manage.changes() !== this.changesAtLoad;
      if (!outdated || this.manage.managing() || this.loading()) return;
      // «—» finché arriva la lista nuova: quella vecchia direbbe attiva una mod appena disattivata (P-09)
      this.mods.set(null);
      this.load();
    });
  }

  /** Prima lettura, «Riprova» e uscita da «Gestisci» dopo un'azione. L'errore precedente resta finché una lettura non riesce. */
  protected load(): void {
    if (this.loading()) return;
    this.loading.set(true);
    this.changesAtLoad = this.manage.changes();
    this.request = this.http
      .get<ModsResponse>(MODS_URL)
      .pipe(timeout(MODS_TIMEOUT_MS))
      .subscribe({
        next: (mods) => {
          this.mods.set(mods);
          this.error.set(null);
          this.loading.set(false);
        },
        error: (error: unknown) => {
          // Il 401 lo gestisce l'interceptor, che riporta al login (R-02)
          if (!(error instanceof HttpErrorResponse && error.status === 401)) {
            this.error.set(errorMessage(error));
          }
          this.loading.set(false);
        },
      });
  }

  /** Apre una scheda scrivendola nell'indirizzo, senza aggiungere voci alla cronologia. */
  protected selectTab(tab: ModsTab): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [TAB_PARAM]: tab === 'elenco' ? null : tab },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  private isVisible(): boolean {
    return this.document.visibilityState === 'visible';
  }
}
