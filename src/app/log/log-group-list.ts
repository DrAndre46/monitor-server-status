import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { MessageGroup, RuleRef } from '../../../shared/api-types';
import { IMPACTS } from '../shared/charts/impact';
import { formatTimeOnDay } from '../shared/format';
import { describeAttribution, type LogEntry, type LogModView } from './log-view';

interface ImpactView {
  readonly label: string;
  /** `var(--impact-…)`, da passare al CSS: il colore non è mai scritto a mano (§9.5). */
  readonly color: string;
}

const IMPACT_VIEW: Readonly<Record<string, ImpactView>> = Object.fromEntries(
  IMPACTS.map(({ impact, label, color }) => [impact, { label, color: `var(${color})` }]),
);

interface ChipView {
  readonly label: string;
  readonly count: number;
  /** Nessun colore per i non classificati: non hanno un impatto. */
  readonly color: string | null;
}

interface ExampleView {
  readonly text: string;
  readonly stack: string;
  readonly stackLines: number;
}

interface GroupRow {
  readonly key: string;
  readonly title: string;
  readonly count: number;
  readonly impact: ImpactView | null;
  readonly level: string;
  /** Un'attribuzione dedotta si dichiara «probabile» (P-09, R-42). */
  readonly probable: boolean;
  readonly rule: RuleRef | null;
  readonly attribution: string;
  readonly period: string | null;
  readonly examples: readonly ExampleView[];
}

interface ModRow {
  readonly mod: string;
  readonly chips: readonly ChipView[];
  readonly groups: readonly GroupRow[];
}

// «dal 19:02 al 20:41», oppure l'ora sola se coincidono; l'unica che c'è se manca l'altra; niente se il log non le dà
function periodOf(group: MessageGroup, analyzedAt: string): string | null {
  const first = formatTimeOnDay(group.firstAt, analyzedAt);
  const last = formatTimeOnDay(group.lastAt, analyzedAt);
  if (first === null || last === null) return first ?? last;
  return first === last ? first : `dal ${first} al ${last}`;
}

function groupRow(entry: LogEntry, analyzedAt: string): GroupRow {
  const { group } = entry;
  return {
    key: entry.key,
    title: entry.title,
    count: group.count,
    impact: entry.impact === null ? null : (IMPACT_VIEW[entry.impact] ?? null),
    level: group.level,
    probable: group.attribution.certainty === 'probabile',
    rule: group.rule,
    attribution: describeAttribution(group),
    period: periodOf(group, analyzedAt),
    examples: group.examples.map((example) => ({
      text: example.text,
      stack: example.stack.join('\n'),
      stackLines: example.stack.length,
    })),
  };
}

// Un chip per impatto con messaggi, dal più grave, poi i non classificati
function chipsOf(view: LogModView): ChipView[] {
  const chips: ChipView[] = IMPACTS.map(({ impact, label, color }) => ({
    label,
    count: view.counts[impact],
    color: `var(${color})`,
  }));
  chips.push({ label: 'Non classificati', count: view.counts.unclassified, color: null });
  return chips.filter((chip) => chip.count > 0);
}

/**
 * Elenco dei messaggi del log per mod e, dentro ogni mod, per gruppo (R-41, R-42, R-43, D-83): ogni mod e
 * ogni gruppo è un `<details>` nativo (D-29). Il gruppo mostra spiegazione, «Cosa fare», come si è arrivati
 * alla mod, quando è comparso e gli esempi con il call stack. Le mod partono chiuse, tranne quando ne resta una sola.
 */
@Component({
  selector: 'app-log-group-list',
  templateUrl: './log-group-list.html',
  styleUrl: './log-group-list.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LogGroupList {
  /** Sezioni già filtrate e ordinate da `buildLogView`. */
  readonly mods = input.required<readonly LogModView[]>();
  /** Ora dell'analisi: gli orari dei messaggi mostrano il giorno solo se è un altro (P-09). */
  readonly analyzedAt = input.required<string>();

  protected readonly rows = computed<ModRow[]>(() => {
    const analyzedAt = this.analyzedAt();
    return this.mods().map((view) => ({
      mod: view.mod,
      chips: chipsOf(view),
      groups: view.entries.map((entry) => groupRow(entry, analyzedAt)),
    }));
  });

  /** Con una sola mod (filtro, o arrivo da `?mod=`) la sua sezione parte aperta (D-83). */
  protected readonly single = computed(() => this.mods().length === 1);
}
