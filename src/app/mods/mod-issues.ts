import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { LogAnalysis } from '../../../shared/api-types';
import { Panel } from '../shared/panel';
import { issueRows } from './mod-view';

/**
 * Elenco delle mod con errori o avvisi (R-31, D-10, 02-design.md §9.2): ordinate per impatto e poi per numero di
 * messaggi, comprese quelle con soli avvisi a basso impatto, ognuna con il link al Log già filtrato su quella mod
 * (`/log?mod=NOME`, D-83). I dati vengono dall'analisi: il componente non fa richieste.
 */
@Component({
  selector: 'app-mod-issues',
  imports: [Panel, RouterLink],
  templateUrl: './mod-issues.html',
  styleUrls: ['./mod-list.css', './mod-issues.css'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ModIssues {
  readonly analysis = input.required<LogAnalysis>();

  protected readonly rows = computed(() => issueRows(this.analysis()));
  protected readonly summary = computed(() => `${this.rows().length} mod`);
}
