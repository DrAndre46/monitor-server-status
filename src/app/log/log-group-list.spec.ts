import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import type { MessageGroup } from '../../../shared/api-types';
import { UNKNOWN, group, rule } from '../core/analysis.testing';
import { LogGroupList } from './log-group-list';
import { NO_FILTERS, buildLogIndex, buildLogView } from './log-view';

// Orari locali del computer di prova, così il risultato non dipende dal suo fuso
const at = (day: number, hours: number, minutes: number): string =>
  new Date(2026, 10, day, hours, minutes).toISOString();

const ANALYZED_AT = at(12, 21, 8);

const HIGH = group({
  rule: rule({
    title: 'File mancante nella mod',
    explanation: 'Manca un file: la mod può restare senza texture.',
    action: 'Reinstalla la mod.',
    impact: 'alto',
  }),
  count: 60,
  firstAt: at(12, 19, 2),
  lastAt: at(12, 20, 41),
  examples: [
    { text: 'Error: manca Z:/data/mods/FS25_Crai2/a.dds', stack: [] },
    {
      text: 'Error: manca Z:/data/mods/FS25_Crai2/b.dds\nseconda riga',
      stack: ['mod.lua:12 in function uno', 'mod.lua:30 in function due'],
    },
  ],
});

const MEDIUM_PROBABLE = group({
  rule: rule({ title: 'Parametro non valido', impact: 'medio', explanation: 'Valore strano.' }),
  level: 'Warning',
  attribution: { mod: 'FS25_Crai2', certainty: 'probabile', method: 'vicinanza' },
  count: 4,
  firstAt: at(10, 19, 2),
  lastAt: at(10, 19, 2),
  examples: [],
});

const UNCLASSIFIED = group({
  rule: null,
  level: 'Warning',
  count: 7,
  firstAt: null,
  lastAt: null,
  examples: [{ text: 'Qualcosa di mai visto\nseconda riga', stack: [] }],
});

const OTHER_MOD = group({
  rule: rule({ title: 'Texture troppo grande', impact: 'basso' }),
  attribution: { mod: 'FS25_Alfa', certainty: 'certa', method: 'citazione' },
  count: 3,
});

const GAME = group({
  rule: rule({ title: 'Voce non supportata', impact: 'medio' }),
  attribution: UNKNOWN,
  count: 5,
});

async function render(
  groups: MessageGroup[],
  filters = NO_FILTERS,
): Promise<ComponentFixture<LogGroupList>> {
  const fixture = TestBed.createComponent(LogGroupList);
  fixture.componentRef.setInput('mods', buildLogView(buildLogIndex(groups), filters));
  fixture.componentRef.setInput('analyzedAt', ANALYZED_AT);
  await fixture.whenStable();
  return fixture;
}

const root = (fixture: ComponentFixture<LogGroupList>): HTMLElement =>
  fixture.nativeElement as HTMLElement;

function text(element: Element | null | undefined): string {
  return element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}

// Riquadro «Livello / Mod / Quando» del gruppo `index`, come coppie etichetta → valore
function meta(fixture: ComponentFixture<LogGroupList>, index = 0): Record<string, string> {
  const list = root(fixture).querySelectorAll('.meta')[index];
  const labels = Array.from(list?.querySelectorAll('dt') ?? []).map((dt) => text(dt));
  const values = Array.from(list?.querySelectorAll('dd') ?? []).map((dd) => text(dd));
  return Object.fromEntries(labels.map((label, i) => [label, values[i] ?? '']));
}

const modSections = (fixture: ComponentFixture<LogGroupList>): HTMLDetailsElement[] =>
  Array.from(root(fixture).querySelectorAll<HTMLDetailsElement>('details.mod'));

describe('LogGroupList', () => {
  describe('raggruppamento per mod e per gruppo (R-43)', () => {
    it('una sezione per mod, con i numeri per impatto, nell’ordine ricevuto', async () => {
      const fixture = await render([HIGH, MEDIUM_PROBABLE, UNCLASSIFIED, GAME, OTHER_MOD]);
      const sections = modSections(fixture);

      expect(sections.map((s) => text(s.querySelector('.mod-name')))).toEqual([
        'FS25_Crai2',
        'Gioco / sconosciuta',
        'FS25_Alfa',
      ]);
      expect(text(sections[0]?.querySelector('.chips'))).toBe('Alto 60 Medio 4 Non classificati 7');
      expect(text(sections[1]?.querySelector('.chips'))).toBe('Medio 5');
      expect(text(sections[2]?.querySelector('.chips'))).toBe('Basso 3');
    });

    it('dentro la mod i gruppi hanno impatto, titolo, conteggio e livello', async () => {
      const fixture = await render([HIGH, MEDIUM_PROBABLE]);
      const [high, medium] = Array.from(root(fixture).querySelectorAll('details.group > summary'));

      expect(text(high)).toBe('Alto File mancante nella mod ×60 Error');
      expect(text(medium)).toBe('Medio Parametro non valido ×4 Warning · mod probabile');
    });

    it('un gruppo senza regola ha il badge «Non classificato» e come titolo la prima riga del testo', async () => {
      const fixture = await render([UNCLASSIFIED]);
      const summary = root(fixture).querySelector('details.group > summary');

      expect(text(summary)).toBe('Non classificato Qualcosa di mai visto ×7 Warning');
      expect(text(root(fixture).querySelector('.body p'))).toBe(
        'Nessuna regola riconosce ancora questo messaggio.',
      );
    });

    it('senza gruppi non mostra nulla', async () => {
      const fixture = await render([]);

      expect(root(fixture).querySelector('details')).toBeNull();
    });
  });

  describe('apertura', () => {
    it('con più mod le sezioni e i gruppi partono chiusi', async () => {
      const fixture = await render([HIGH, OTHER_MOD]);

      expect(modSections(fixture).map((s) => s.open)).toEqual([false, false]);
      expect(
        Array.from(root(fixture).querySelectorAll('details.group')).some(
          (d) => (d as HTMLDetailsElement).open,
        ),
      ).toBe(false);
    });

    it('con una sola mod la sezione parte aperta, i gruppi no', async () => {
      const fixture = await render([HIGH, OTHER_MOD], { ...NO_FILTERS, mod: 'FS25_Alfa' });

      expect(modSections(fixture).map((s) => s.open)).toEqual([true]);
      expect(root(fixture).querySelector<HTMLDetailsElement>('details.group')?.open).toBe(false);
    });
  });

  describe('corpo di un gruppo (R-41, R-42)', () => {
    it('mostra spiegazione, «Cosa fare», livello e come si è arrivati alla mod', async () => {
      const fixture = await render([HIGH]);
      const body = root(fixture).querySelector('.body');

      expect(text(body?.querySelectorAll('p')[0])).toBe(
        'Manca un file: la mod può restare senza texture.',
      );
      expect(text(body?.querySelectorAll('p')[1])).toBe('Cosa fare: Reinstalla la mod.');
      expect(meta(fixture)).toMatchObject({
        Livello: 'Error',
        Mod: 'certa, dal percorso del file nel messaggio',
      });
    });

    it('una mod dedotta si dichiara «probabile» (P-09)', async () => {
      const fixture = await render([MEDIUM_PROBABLE]);

      expect(meta(fixture)['Mod']).toBe('probabile, da una riga vicina con lo stesso orario');
    });

    it('per «Gioco / sconosciuta» non inventa un metodo', async () => {
      const fixture = await render([GAME]);

      expect(meta(fixture)['Mod']).toBe('Nessuna mod trovata nel messaggio');
    });

    it('mostra primo e ultimo messaggio; il giorno solo se non è quello dell’analisi', async () => {
      const fixture = await render([HIGH, MEDIUM_PROBABLE, UNCLASSIFIED]);

      expect(meta(fixture, 0)['Quando']).toBe('dal 19:02 al 20:41');
      // Stesso orario di primo e ultimo, ma di un altro giorno: «10/11 19:02»
      expect(meta(fixture, 1)['Quando']).toBe('10/11 19:02');
      // Senza orari nel log non c'è la riga
      expect(meta(fixture, 2)).not.toHaveProperty('Quando');
    });
  });

  describe('esempi e call stack', () => {
    it('elenca gli esempi con il testo intero, a capo compresi', async () => {
      const fixture = await render([HIGH]);
      const examples = Array.from(root(fixture).querySelectorAll('.examples > li > pre'));

      expect(text(root(fixture).querySelector('.examples-title'))).toBe('Esempi (2)');
      expect(examples.map((pre) => pre.textContent)).toEqual([
        'Error: manca Z:/data/mods/FS25_Crai2/a.dds',
        'Error: manca Z:/data/mods/FS25_Crai2/b.dds\nseconda riga',
      ]);
    });

    it('il call stack sta in una sezione apribile con il numero di righe, solo se c’è', async () => {
      const fixture = await render([HIGH]);
      const stacks = Array.from(
        root(fixture).querySelectorAll<HTMLDetailsElement>('details.stack'),
      );

      expect(stacks).toHaveLength(1);
      expect(text(stacks[0]?.querySelector('summary'))).toBe('Call stack (2 righe)');
      expect(stacks[0]?.open).toBe(false);
      expect(stacks[0]?.querySelector('pre')?.textContent).toBe(
        'mod.lua:12 in function uno\nmod.lua:30 in function due',
      );
    });

    it('senza esempi non c’è la sezione', async () => {
      const fixture = await render([MEDIUM_PROBABLE]);

      expect(root(fixture).querySelector('.examples-title')).toBeNull();
    });
  });
});
