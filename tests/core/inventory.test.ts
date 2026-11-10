import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildInventory } from '../../core/log/inventory';
import { tokenizeLog } from '../../core/log/tokenize';

const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
const readLog = (name: string): string => readFileSync(join(fixtures, name), 'utf8');
const inventoryOf = (text: string) => buildInventory(tokenizeLog(text).messages);

const HASH = '0123456789abcdef0123456789abcdef';
const HASH_2 = 'fedcba9876543210fedcba9876543210';
const STAMP = '2026-10-28 23:56:10.906';

const available = (name: string, version = '1.0.0.0', hash = HASH) =>
  `Available mod: (Hash: ${hash}) (Version: ${version}) ${name}`;
const adding = (fields: string, hash = HASH) => `${STAMP}      adding mod ${fields} ${hash}`;

describe('buildInventory sul log delle 23:54', () => {
  const inventory = inventoryOf(readLog('log_2026-10-28_23-54-48.txt'));

  it('conta presenti, DLC disponibili, aggiunte e non aggiunte (R-30, R-32)', () => {
    expect(inventory.counts).toEqual({
      present: 995,
      availableDlc: 11,
      added: 990,
      addedMods: 981,
      addedDlc: 9,
      notAdded: 14,
      discarded: 2,
      notLoaded: 12,
      loaded: 981,
      active: 990,
    });
  });

  it('applica la formula: attive = presenti + DLC aggiunti − non aggiunte', () => {
    const { present, addedDlc, notAdded, active } = inventory.counts;
    expect(active).toBe(present + addedDlc - notAdded);
    // Le aggiunte sono le mod attive del feed (V-4): 981 mod + 9 DLC
    expect(active).toBe(inventory.counts.added);
  });

  it('separa le 2 scartate con `Missing title` dalle 12 non caricate', () => {
    const discarded = inventory.notAdded.filter((entry) => entry.status === 'scartata');
    expect(discarded.map((entry) => entry.name)).toEqual([
      'FS25_Carri_a_coclea_Renaioli',
      'FS25_Grazioli_V1_0',
    ]);
    expect(discarded[0]).toMatchObject({
      reason: 'Error: Missing title in mod FS25_Carri_a_coclea_Renaioli',
      reasonLine: 254,
    });
    const notLoaded = inventory.notAdded.filter((entry) => entry.status === 'non-caricata');
    expect(notLoaded).toHaveLength(12);
    expect(notLoaded.every((entry) => entry.reason === null && entry.reasonLine === null)).toBe(
      true,
    );
  });

  it('legge le versioni con spazi, sia fra le presenti sia fra le aggiunte', () => {
    const presentMod = inventory.present.find((entry) => entry.name === 'FS25_T7_HD_SeriesLUWZ');
    expect(presentMod).toMatchObject({
      version: '1.0.0.0 [RC]',
      hash: '5aad64567e2d823d4927e477d401f1e0',
    });
    const addedMod = inventory.added.find((entry) => entry.name === 'FS25_T7_HD_SeriesLUWZ');
    expect(addedMod).toEqual({
      name: 'FS25_T7_HD_SeriesLUWZ',
      title: 'New Holland T7 Heavy Duty Stage V edit by zijuzemedelstvim',
      version: '1.0.0.0 [RC]',
      author: 'Shifty',
      hash: '5aad64567e2d823d4927e477d401f1e0',
      isDlc: false,
      line: 1436,
    });
  });

  it('nessuna versione resta con residui di parsing', () => {
    // Due mod dichiarano la versione `2` (FS25_BossiniRA200, FS25_Pellicano): non si pretende il formato a quattro numeri
    for (const entry of [...inventory.present, ...inventory.added]) {
      expect(entry.version).toMatch(/^\d+(\.\d+)*( \[[^\]]+\])?$/);
    }
  });

  it('legge autore con virgole e spazi, e i DLC di GIANTS', () => {
    const crop = inventory.added.find((entry) => entry.name === 'FS25_MonosemSuperCrop');
    expect(crop).toMatchObject({
      title: 'Monosem SuperCrop 6Rows',
      author: 'Rooster Mods, 46 Mods, Xixo, Shark',
    });
    const dlc = inventory.added.find((entry) => entry.name === 'pdlc_highlandsFishingPack');
    expect(dlc).toMatchObject({
      title: 'Highlands Fishing Expansion',
      version: '1.6.0.0',
      author: 'GIANTS Software',
      hash: '6590b09c4faf09e6fefc876c27afe0e9',
      isDlc: true,
    });
  });

  it('non conta `Load mod: Screenshot Mode` né le altre righe `Load mod:` che non sono mod', () => {
    // 983 righe `Load mod:` nel log, 2 non sono mod: `Screenshot Mode (v1.0.0.1) by …` e `TidyShop: ModTitles (v…) by …`
    expect(inventory.loaded).toHaveLength(981);
    expect(inventory.loaded).not.toContain('Screenshot Mode (v1.0.0.1) by Monsieur Bab');
    expect(inventory.loaded.every((name) => inventory.present.some((m) => m.name === name))).toBe(
      true,
    );
  });

  it('le mod caricate sono tutte e sole le mod aggiunte, DLC esclusi', () => {
    const addedMods = inventory.added.filter((entry) => !entry.isDlc).map((entry) => entry.name);
    expect([...inventory.loaded].sort()).toEqual([...addedMods].sort());
  });

  it('le aggiunte non DLC stanno tutte fra le presenti, i DLC aggiunti fra i DLC disponibili', () => {
    const presentNames = new Set(inventory.present.map((entry) => entry.name));
    const dlcNames = new Set(inventory.availableDlc.map((entry) => entry.name));
    for (const entry of inventory.added) {
      expect(entry.isDlc ? dlcNames.has(entry.name) : presentNames.has(entry.name)).toBe(true);
    }
  });

  it('nessuna mod non aggiunta è anche aggiunta, e i nomi non si ripetono', () => {
    const addedNames = new Set(inventory.added.map((entry) => entry.name));
    expect(inventory.notAdded.some((entry) => addedNames.has(entry.name))).toBe(false);
    expect(new Set(inventory.present.map((entry) => entry.name)).size).toBe(995);
    expect(addedNames.size).toBe(990);
  });

  it('legge i DLC disponibili con nome, hash e versione, senza `Revision`', () => {
    const dlc = inventory.availableDlc.find((entry) => entry.name === 'pdlc_nexatPack');
    expect(dlc).toMatchObject({
      hash: '51f9096799dd008e697d8a2e06d60643',
      version: '1.3.1.0',
    });
    expect(inventory.availableDlc.every((entry) => entry.name.startsWith('pdlc_'))).toBe(true);
  });
});

describe('buildInventory sul log delle 22:19', () => {
  it('con il log precedente la formula dà il suo numero: 995 + 9 − 15 = 989', () => {
    const { counts } = inventoryOf(readLog('log_2026-10-28_22-19-16.txt'));
    expect(counts).toMatchObject({
      present: 995,
      availableDlc: 11,
      added: 989,
      addedMods: 980,
      addedDlc: 9,
      notAdded: 15,
      discarded: 2,
      notLoaded: 13,
      loaded: 980,
      active: 989,
    });
  });
});

describe('buildInventory su righe sintetiche', () => {
  it('con un log vuoto dà un inventario vuoto', () => {
    const { counts, notAdded } = inventoryOf('');
    expect(counts.present + counts.added + counts.loaded + counts.active).toBe(0);
    expect(notAdded).toEqual([]);
  });

  it('legge una versione con più spazi e il nome come ultimo token', () => {
    const { present } = inventoryOf(available('FS25_Test', '1.0.0.0 [RC] beta 2'));
    expect(present).toEqual([
      { name: 'FS25_Test', hash: HASH, version: '1.0.0.0 [RC] beta 2', line: 1 },
    ]);
  });

  it('una mod con `Load mod:` ma senza `adding mod` è non aggiunta, non scartata', () => {
    const text = [
      available('FS25_A'),
      available('FS25_B', '1.0.0.0', HASH_2),
      adding('Mod A;1.0.0.0;Autore;FS25_A'),
      `${STAMP}   Load mod: FS25_A`,
      `${STAMP}   Load mod: FS25_B`,
    ].join('\r\n');
    const inventory = inventoryOf(text);
    expect(inventory.notAdded.map((entry) => [entry.name, entry.status])).toEqual([
      ['FS25_B', 'non-caricata'],
    ]);
    expect(inventory.counts).toMatchObject({ present: 2, added: 1, notAdded: 1, active: 1 });
    expect(inventory.loaded).toEqual(['FS25_A', 'FS25_B']);
  });

  it('`Missing title` scarta solo se la mod non è stata aggiunta', () => {
    const text = [
      available('FS25_Dropped'),
      'Error: Missing title in mod FS25_Dropped',
      available('FS25_Kept', '1.0.0.0', HASH_2),
      'Error: Missing title in mod FS25_Kept',
      adding('Kept;1.0.0.0;Autore;FS25_Kept', HASH_2),
    ].join('\n');
    const inventory = inventoryOf(text);
    expect(inventory.notAdded).toHaveLength(1);
    expect(inventory.notAdded[0]).toMatchObject({
      name: 'FS25_Dropped',
      status: 'scartata',
      reason: 'Error: Missing title in mod FS25_Dropped',
      reasonLine: 2,
    });
    expect(inventory.counts).toMatchObject({ discarded: 1, notLoaded: 0 });
  });

  it('un `Missing title` per una mod che non è nell’inventario non crea nulla', () => {
    const inventory = inventoryOf('Error: Missing title in mod FS25_Ghost\n');
    expect(inventory.notAdded).toEqual([]);
    expect(inventory.counts.discarded).toBe(0);
  });

  it('un titolo con `;` si legge da destra e non sposta gli altri campi', () => {
    const inventory = inventoryOf(adding('Fendt 1000; Vario;1.0.0.0;Autore;FS25_Fendt'));
    expect(inventory.added).toHaveLength(1);
    expect(inventory.added[0]).toMatchObject({
      name: 'FS25_Fendt',
      title: 'Fendt 1000; Vario',
      version: '1.0.0.0',
      author: 'Autore',
    });
  });

  it('ignora una riga `adding mod` senza i quattro campi', () => {
    const inventory = inventoryOf(adding('Solo titolo;1.0.0.0'));
    expect(inventory.added).toEqual([]);
    expect(inventory.counts.added).toBe(0);
  });

  it('se una mod compare due volte in `Available mod` conta la prima', () => {
    const inventory = inventoryOf(
      [available('FS25_Dup', '1.0.0.0'), available('FS25_Dup', '2.0.0.0', HASH_2)].join('\n'),
    );
    expect(inventory.present).toHaveLength(1);
    expect(inventory.present[0]).toMatchObject({ version: '1.0.0.0', line: 1 });
  });

  it('un DLC aggiunto si somma alle attive ma non è fra le mod presenti', () => {
    const text = [
      available('FS25_A'),
      `Available dlc: (Hash: ${HASH_2}) (Version: 1.2.0.0) pdlc_testPack (Revision: 1 / Build: b1)`,
      adding('Test Pack;1.2.0.0;GIANTS Software;pdlc_testPack', HASH_2),
      adding('Mod A;1.0.0.0;Autore;FS25_A'),
    ].join('\n');
    const { counts, availableDlc } = inventoryOf(text);
    expect(availableDlc.map((entry) => entry.name)).toEqual(['pdlc_testPack']);
    expect(counts).toMatchObject({ present: 1, availableDlc: 1, added: 2, addedDlc: 1, active: 2 });
  });

  it('LF e CRLF danno lo stesso inventario', () => {
    const lines = [available('FS25_A'), adding('Mod A;1.0.0.0;Autore;FS25_A')];
    expect(inventoryOf(lines.join('\r\n') + '\r\n')).toEqual(inventoryOf(lines.join('\n') + '\n'));
  });
});
