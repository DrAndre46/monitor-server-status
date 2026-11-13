import type {
  Attribution,
  ConflictHint,
  LogAnalysis,
  MessageGroup,
  ModReport,
  RuleRef,
} from '../../../shared/api-types';

/**
 * Dati finti per i test dell'analisi del log (store, pulsante, pannello, grafici): nessun legame con i log
 * veri. Usato solo dai file *.spec.ts.
 */

export function rule(overrides: Partial<RuleRef> = {}): RuleRef {
  return {
    id: 'resource-not-found',
    title: 'File mancante nella mod',
    explanation: 'Manca un file: la mod può restare senza texture.',
    action: 'Reinstalla la mod.',
    impact: 'alto',
    ...overrides,
  };
}

const KNOWN: Attribution = { mod: 'FS25_Crai2', certainty: 'certa', method: 'percorso' };
export const UNKNOWN: Attribution = { mod: null, certainty: null, method: null };

export function group(overrides: Partial<MessageGroup> = {}): MessageGroup {
  return {
    rule: rule(),
    level: 'Error',
    attribution: KNOWN,
    count: 10,
    firstAt: '2026-11-12T10:00:00.000Z',
    lastAt: '2026-11-12T10:05:00.000Z',
    examples: [],
    ...overrides,
  };
}

/** `overrides` cambia gli altri campi (stato, motivo, `inSavegame`…); i conteggi si passano a parte. */
export function report(
  name: string,
  counts: Partial<ModReport['counts']> = {},
  overrides: Partial<Omit<ModReport, 'name' | 'counts'>> = {},
): ModReport {
  return {
    name,
    title: null,
    version: null,
    status: 'attiva',
    discardReason: null,
    inSavegame: null,
    ...overrides,
    counts: { alto: 0, medio: 0, basso: 0, ...counts },
  };
}

export function conflict(overrides: Partial<ConflictHint> = {}): ConflictHint {
  return {
    kind: 'DUPLICATO',
    mods: ['FS25_Crai2', 'FS25_Crai2_copia'],
    confidence: 'alta',
    detail: 'Le due mod hanno lo stesso hash.',
    ...overrides,
  };
}

export function sampleAnalysis(overrides: Partial<LogAnalysis> = {}): LogAnalysis {
  return {
    analyzedAt: '2026-11-12T21:08:00.000Z',
    file: { name: 'log_2026-11-12_18-58-59.txt', sizeBytes: 719 * 1024 },
    session: {
      startedAt: '2026-11-12T18:58:59.000Z',
      enteredGameplayAt: '2026-11-12T19:02:00.000Z',
      lastSaveAt: '2026-11-12T20:41:00.000Z',
    },
    totals: { alto: 212, medio: 148, basso: 390, unclassified: 12 },
    noise: [],
    mods: {
      presentCount: 995,
      addedCount: 990,
      dlcCount: 9,
      reports: [
        report('FS25_Crai2', { alto: 60, medio: 40, basso: 18 }),
        report('FS25_EsempioMod', { alto: 30, medio: 10, basso: 24 }),
        report('FS25_EsempioFieno', { alto: 10, medio: 7, basso: 20 }),
      ],
    },
    groups: [group()],
    conflicts: [],
    savegameRead: true,
    ...overrides,
  };
}
