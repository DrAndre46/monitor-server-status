import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AnalysisStore } from '../core/analysis-store';
import { AnalyzeButton } from '../shared/analyze-button';
import { ChartCanvas } from '../shared/chart-canvas';
import { buildImpactChart, impactTotal } from '../shared/charts/impact-chart';
import { IMPACTS } from '../shared/charts/impact';
import { buildTopModsChart } from '../shared/charts/top-mods-chart';
import { formatSize, formatTime } from '../shared/format';
import { Icon } from '../shared/icon';
import { Panel } from '../shared/panel';
import { topProblems } from './top-problems';

/** Nome della mod quando nessun metodo di attribuzione la trova (R-42, D-75). */
const UNKNOWN_MOD = 'Gioco / sconosciuta';

const IMPACT_VIEW = Object.fromEntries(IMPACTS.map((entry) => [entry.impact, entry]));

/**
 * Pannello «Ultimo log» della Home (R-14, D-69, 02-design.md §9.2, §9.6): pulsante «Analizza log»,
 * riga dell'analisi, ciambella dei messaggi per impatto, barre delle 3 mod peggiori, 3 problemi più
 * frequenti e link alla pagina Log. Prima di un'analisi dice come farla. Un errore si mostra sopra e
 * lascia visibile l'analisi precedente (R-40).
 */
@Component({
  selector: 'app-log-summary-panel',
  imports: [Panel, AnalyzeButton, ChartCanvas, Icon, RouterLink],
  templateUrl: './log-summary-panel.html',
  styleUrl: './log-summary-panel.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LogSummaryPanel {
  protected readonly store = inject(AnalysisStore);

  protected readonly view = computed(() => {
    const analysis = this.store.analysis();
    if (analysis === null) return null;
    return {
      analyzedAt: formatTime(analysis.analyzedAt),
      file: analysis.file.name,
      size: formatSize(analysis.file.sizeBytes),
      lastSave: formatTime(analysis.session.lastSaveAt),
      impactChart: buildImpactChart(analysis.totals),
      total: impactTotal(analysis.totals),
      modsChart: buildTopModsChart(analysis.mods.reports),
      problems: topProblems(analysis.groups).map((problem) => {
        const impact = IMPACT_VIEW[problem.rule.impact];
        return {
          title: problem.rule.title,
          explanation: problem.rule.explanation,
          count: problem.count,
          impactLabel: impact?.label ?? problem.rule.impact,
          impactColor: `var(${impact?.color ?? '--text-muted'})`,
          mod: problem.attribution.mod ?? UNKNOWN_MOD,
          // Un'attribuzione dedotta si dichiara «probabile» (P-09, R-42)
          probable: problem.attribution.certainty === 'probabile',
        };
      }),
    };
  });
}
