import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { LogAnalysis } from '../../../shared/api-types';
import { IMPACTS } from '../shared/charts/impact';
import { FilterChips, type ChipOption } from '../shared/filter-chips';
import { Panel } from '../shared/panel';
import { SearchField } from '../shared/search-field';
import { issueRows, issuesWithImpact, searchRows, type IssueImpactFilter } from './mod-view';

const IMPACT_OPTIONS: readonly Omit<ChipOption<IssueImpactFilter>, 'count'>[] = [
  { id: 'tutte', label: 'Tutte' },
  ...IMPACTS.map(({ impact, label }) => ({ id: impact, label })),
];

/**
 * Elenco delle mod con errori o avvisi (R-31, D-10, 02-design.md §9.2): ordinate per impatto e poi per numero di
 * messaggi, comprese quelle con soli avvisi a basso impatto, ognuna con il link al Log già filtrato su quella mod
 * (`/log?mod=NOME`, D-83). La ricerca per titolo o nome tecnico e il filtro «Impatto» restringono l'elenco, che
 * parte completo (D-10, D-99). I dati vengono dall'analisi: il componente non fa richieste.
 */
@Component({
  selector: 'app-mod-issues',
  imports: [FilterChips, Panel, RouterLink, SearchField],
  templateUrl: './mod-issues.html',
  styleUrls: ['./mod-list.css', './mod-issues.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModIssues {
  readonly analysis = input.required<LogAnalysis>();

  protected readonly query = signal('');
  protected readonly impact = signal<IssueImpactFilter>('tutte');

  protected readonly rows = computed(() => issueRows(this.analysis()));
  private readonly found = computed(() => searchRows(this.rows(), this.query()));
  protected readonly visible = computed(() => issuesWithImpact(this.found(), this.impact()));

  // I numeri seguono la ricerca, non l'impatto scelto, altrimenti gli altri chip andrebbero a 0 (D-99)
  protected readonly impactOptions = computed<readonly ChipOption<IssueImpactFilter>[]>(() =>
    IMPACT_OPTIONS.map(({ id, label }) => ({
      id,
      label,
      count: issuesWithImpact(this.found(), id).length,
    })),
  );

  // «73 mod», oppure «4 di 73 mod» quando ricerca o filtro ne nascondono una parte
  protected readonly summary = computed(() => {
    const total = this.rows().length;
    const shown = this.visible().length;
    return shown === total ? `${total} mod` : `${shown} di ${total} mod`;
  });
}
