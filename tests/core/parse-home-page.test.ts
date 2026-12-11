// Pagina iniziale di GIANTS: partita in corso o ferma e campi del form di avvio (T-50; R-44, V-14).
// Si prova sul fixture del form a partita ferma (struttura della pagina vera dell'11/12, con valori finti)
// e su varianti: slot vuoto, casella segnata, campi sconosciuti, mancanti o fuori forma. Se `samples/` c'è,
// si prova anche la pagina vera, con nome e password già sostituiti da valori finti.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  HomePageParseError,
  START_FIELD_NAMES,
  isEmptySavegameLabel,
  parseHomePage,
  type HomePageParseErrorReason,
} from '../../core/giants/parse-home-page';

const fixtures = fileURLToPath(new URL('../fixtures', import.meta.url));
const samples = fileURLToPath(new URL('../../samples', import.meta.url));
const STOPPED = readFileSync(join(fixtures, 'game-page-stopped.html'), 'utf8');
const RUNNING = readFileSync(join(fixtures, 'game-page-running.html'), 'utf8');

// Come lo apre il browser: nome e password già scritti (valori finti), slot 1 (pieno), lingua italiano,
// salvataggio ogni 20 min, API ogni 60 s
const IDENTITY_FIELDS = [
  ['game_name', 'Partita di prova'],
  ['admin_password', 'finta-admin-1'],
  ['game_password', 'finta-gioco-2'],
];
const SLOT_1_FIELDS = [
  ...IDENTITY_FIELDS,
  ['savegame', '1'],
  ['mp_language', 'it'],
  ['auto_save_interval', '20'],
  ['stats_interval', '60'],
  ['pause_game_if_empty', '2'],
];

/** Sceglie lo slot 3, vuoto: la pagina allora abilita mappa, soldi, prestito e difficoltà. */
const withEmptySlot = (html: string): string =>
  html
    .replace('<option value="1" selected="selected">', '<option value="1">')
    .replace('<option value="3">', '<option value="3" selected="selected">');

function parseError(html: string): HomePageParseError {
  try {
    parseHomePage(html);
  } catch (error) {
    if (error instanceof HomePageParseError) return error;
    throw error;
  }
  throw new Error('il parser non ha lanciato nessun errore');
}

function expectError(html: string, reason: HomePageParseErrorReason): HomePageParseError {
  const error = parseError(html);
  expect(error.reason).toBe(reason);
  return error;
}

describe('parseHomePage: partita ferma', () => {
  it('con uno slot pieno manda solo i campi sempre attivi, come il browser', () => {
    const page = parseHomePage(STOPPED);
    expect(page.kind).toBe('STOPPED');
    if (page.kind !== 'STOPPED') return;
    expect(page.fields).toEqual(SLOT_1_FIELDS);
    expect(page.summary).toEqual({
      slot: 1,
      isNewGame: false,
      savegameLabel: 'SAVEGAME 1 - Map: Illschwang, Money: 1450000 $',
      mapLabel: 'Illschwang',
      languageLabel: 'Italiano',
      autoSaveMinutes: 20,
      pauseValue: '2',
      crossplay: false,
    });
  });

  it('con uno slot vuoto manda anche mappa, soldi, prestito e difficoltà, nell’ordine del form', () => {
    const page = parseHomePage(withEmptySlot(STOPPED));
    if (page.kind !== 'STOPPED') throw new Error('doveva essere ferma');
    expect(page.fields.map(([name]) => name)).toEqual([
      'game_name',
      'admin_password',
      'game_password',
      'savegame',
      'map_start',
      'initialMoney',
      'initialLoan',
      'economicDifficulty',
      'mp_language',
      'auto_save_interval',
      'stats_interval',
      'pause_game_if_empty',
    ]);
    expect(Object.fromEntries(page.fields)).toMatchObject({
      savegame: '3',
      map_start: 'FS25_Illschwang.zip_Illschwang',
      initialMoney: '100000',
      initialLoan: '0',
      economicDifficulty: '3',
    });
    expect(page.summary.isNewGame).toBe(true);
  });

  it('la casella crossplay parte solo se è segnata', () => {
    const checked = STOPPED.replace(
      '<input type="checkbox" name="crossplay_allowed" >',
      '<input type="checkbox" name="crossplay_allowed" checked="checked">',
    );
    expect(checked).not.toBe(STOPPED);
    const page = parseHomePage(checked);
    if (page.kind !== 'STOPPED') throw new Error('doveva essere ferma');
    expect(page.fields.at(-1)).toEqual(['crossplay_allowed', 'on']);
    expect(page.summary.crossplay).toBe(true);
  });

  it('senza opzione segnata vale la prima, e se più opzioni sono segnate l’ultima', () => {
    const none = STOPPED.replace('<option value="1" selected="selected">', '<option value="1">');
    const first = parseHomePage(none);
    if (first.kind !== 'STOPPED') throw new Error('doveva essere ferma');
    expect(Object.fromEntries(first.fields)['savegame']).toBe('1');
    const two = withEmptySlot(STOPPED).replace('<option value="1">', '<option value="1" selected>');
    const last = parseHomePage(two);
    if (last.kind !== 'STOPPED') throw new Error('doveva essere ferma');
    expect(Object.fromEntries(last.fields)['savegame']).toBe('3');
  });

  it('legge anche attributi senza virgolette, con apici e con spazi attorno al segno =', () => {
    const odd = STOPPED.replace(
      'name="stats_interval" value="60"',
      "name = 'stats_interval' value = 45",
    );
    expect(odd).not.toBe(STOPPED);
    const page = parseHomePage(odd);
    if (page.kind !== 'STOPPED') throw new Error('doveva essere ferma');
    expect(Object.fromEntries(page.fields)['stats_interval']).toBe('45');
  });

  it('decodifica le entità nel testo mostrato (non tocca i valori da mandare)', () => {
    const page = parseHomePage(STOPPED.replace('>Italiano<', '>Italiano &amp; Fran&#231;ais<'));
    if (page.kind !== 'STOPPED') throw new Error('doveva essere ferma');
    expect(page.summary.languageLabel).toBe('Italiano & Français');
  });

  it('ignora i pulsanti e i form delle mod', () => {
    const page = parseHomePage(STOPPED);
    if (page.kind !== 'STOPPED') throw new Error('doveva essere ferma');
    const names = page.fields.map(([name]) => name);
    expect(names).not.toContain('start_server');
    expect(names.every((name) => (START_FIELD_NAMES as readonly string[]).includes(name))).toBe(
      true,
    );
  });
});

describe('parseHomePage: altre pagine', () => {
  it('con Stop e Restart la partita è in corso', () => {
    expect(parseHomePage(RUNNING)).toEqual({ kind: 'RUNNING' });
  });

  it('la pagina di accesso dà LOGIN_PAGE', () => {
    expectError(
      '<html><body><form method="post" action="index.html"><input type="text" name="username">' +
        '<input type="password" name="password"></form></body></html>',
      'LOGIN_PAGE',
    );
  });

  it.each([
    ['una pagina qualunque', '<html><body>niente</body></html>'],
    ['una pagina vuota', ''],
    // Il form di avvio c'è, ma la lettura si è fermata prima della sua chiusura
    ['un form troncato', STOPPED.slice(0, STOPPED.indexOf('name="start_server"') + 20)],
    // Il tag del form manca, come nel campione ridotto a mano: meglio non avviare
    ['senza il tag del form', STOPPED.replace(/<form name="configuration"[^>]*>/, '')],
  ])('%s dà NO_CONFIG_FORM', (_case, html) => {
    expectError(html, 'NO_CONFIG_FORM');
  });

  it('Start e Stop nello stesso form danno UNEXPECTED_FORM', () => {
    const both = RUNNING.replace(
      '<input class="button button-form-submit" type="submit" name="stop_server" value="Stop">',
      '<input type="submit" name="start_server" value="Start">' +
        '<input type="submit" name="stop_server" value="Stop">',
    );
    expectError(both, 'UNEXPECTED_FORM');
  });
});

describe('parseHomePage: form di avvio che non si riconosce (V-14)', () => {
  const field = (name: string, value: string): string =>
    `<input type="text" name="${name}" value="${value}">` +
    '<input class="button button-form-submit" type="submit" name="start_server" value="Start">';
  const withExtra = (extra: string): string =>
    STOPPED.replace(
      '<input class="button button-form-submit" type="submit" name="save_settings" value="Save">',
      extra,
    );

  it('un campo che il sito non conosce fa rifiutare tutto, con il nome ma senza il valore', () => {
    const html = withExtra(field('server_note', 'Nome-Segreto-1'));
    expect(html).not.toBe(STOPPED);
    const error = expectError(html, 'UNEXPECTED_FORM');
    expect(error.message).toContain('server_note');
    expect(error.message).not.toContain('Nome-Segreto-1');
  });

  it('un campo di tipo password fa rifiutare tutto e il valore non esce', () => {
    const html = withExtra(
      '<input type="password" name="admin_secret" value="Valore-Segreto-2">' +
        '<input type="submit" name="start_server" value="Start">',
    );
    const error = expectError(html, 'UNEXPECTED_FORM');
    expect(error.message).toContain('admin_secret');
    expect(error.message).not.toContain('Valore-Segreto-2');
  });

  it('un nome di campo strano non finisce nel messaggio', () => {
    const html = withExtra(
      '<input type="hidden" name="a&lt;b c" value="x"><input type="submit" name="start_server" value="Start">',
    );
    const error = expectError(html, 'UNEXPECTED_FORM');
    expect(error.message).toContain('«?»');
    expect(error.message).not.toContain('a<b');
  });

  it.each(START_FIELD_NAMES.filter((name) => name !== 'crossplay_allowed'))(
    'senza il campo «%s» rifiuta',
    (name) => {
      const html = STOPPED.replace(new RegExp(`name\\s*=\\s*"${name}"`), 'name="altro_nome"');
      expect(html).not.toBe(STOPPED);
      expectError(html, 'UNEXPECTED_FORM');
    },
  );

  it('con un campo doppio rifiuta', () => {
    const html = withExtra(
      '<input type="text" name="stats_interval" value="30">' +
        '<input type="submit" name="start_server" value="Start">',
    );
    const error = expectError(html, 'UNEXPECTED_FORM');
    expect(error.message).toContain('stats_interval');
  });

  it('un campo di un tipo diverso dall’atteso rifiuta', () => {
    const html = STOPPED.replace(
      '<input type="text" name="auto_save_interval" value="20">',
      '<input type="checkbox" name="auto_save_interval" value="20">',
    );
    expect(html).not.toBe(STOPPED);
    expectError(html, 'UNEXPECTED_FORM');
  });

  it.each([
    ['auto_save_interval', '<input type="text" name="auto_save_interval" value="20">', '20; DROP'],
    ['auto_save_interval', '<input type="text" name="auto_save_interval" value="20">', ''],
    ['stats_interval', '<input type="text" name="stats_interval" value="60">', '-5'],
    ['stats_interval', '<input type="text" name="stats_interval" value="60">', '9'.repeat(12)],
  ])(
    'un valore di «%s» fuori forma («%s» → «%s») rifiuta senza mostrare il valore',
    (_n, tag, value) => {
      const html = STOPPED.replace(tag, tag.replace(/value="[^"]*"/, `value="${value}"`));
      expect(html).not.toBe(STOPPED);
      const error = expectError(html, 'UNEXPECTED_FORM');
      if (value !== '') expect(error.message).not.toContain(value);
    },
  );

  it('un campo sempre attivo che la pagina disattiva rifiuta', () => {
    const html = STOPPED.replace(
      '<select name="mp_language">',
      '<select name="mp_language" disabled>',
    );
    expect(html).not.toBe(STOPPED);
    expectError(html, 'UNEXPECTED_FORM');
  });

  it('su uno slot vuoto un campo della partita nuova disattivato rifiuta: niente invio a metà', () => {
    const html = withEmptySlot(STOPPED).replace(
      '<select name="map_start" id="mapSelector">',
      '<select name="map_start" id="mapSelector" disabled>',
    );
    expect(html).not.toBe(withEmptySlot(STOPPED));
    const error = expectError(html, 'UNEXPECTED_FORM');
    expect(error.message).toContain('map_start');
  });

  it('un valore di mappa fuori forma su uno slot vuoto rifiuta', () => {
    const html = withEmptySlot(STOPPED).replace(
      'value="FS25_Illschwang.zip_Illschwang" selected="selected"',
      'value="../../etc" selected="selected"',
    );
    expect(html).not.toBe(withEmptySlot(STOPPED));
    expectError(html, 'UNEXPECTED_FORM');
  });
});

describe('parseHomePage: nome e password della partita (V-14, D-116)', () => {
  const identity = (name: string, value: string): string =>
    STOPPED.replace(new RegExp(`(name="${name}" value=")[^"]*(")`), `$1${value}$2`);
  const fieldsOf = (html: string): Record<string, string> => {
    const page = parseHomePage(html);
    if (page.kind !== 'STOPPED') throw new Error('doveva essere ferma');
    return Object.fromEntries(page.fields);
  };

  it('li rimanda com’erano, anche quando la pagina li chiude con «/>»', () => {
    expect(STOPPED).toContain('name="game_name" value="Partita di prova"/>');
    expect(fieldsOf(STOPPED)).toMatchObject(Object.fromEntries(IDENTITY_FIELDS));
  });

  it('decodifica le entità del valore e tiene spazi e simboli', () => {
    const fields = fieldsOf(identity('game_name', 'Agri &amp; Co. &#8211; 3.0'));
    expect(fields['game_name']).toBe('Agri & Co. – 3.0');
  });

  it('la password della partita può essere vuota: senza password si gioca lo stesso', () => {
    expect(fieldsOf(identity('game_password', ''))['game_password']).toBe('');
  });

  it('non finiscono nel riepilogo che arriva al browser', () => {
    const page = parseHomePage(STOPPED);
    if (page.kind !== 'STOPPED') throw new Error('doveva essere ferma');
    const text = JSON.stringify(page.summary);
    for (const [, value] of IDENTITY_FIELDS) expect(text).not.toContain(value);
  });

  it.each([
    ['un nome vuoto', 'game_name', ''],
    ['un nome con un a capo', 'game_name', 'a&#10;b'],
    ['un nome troppo lungo', 'game_name', 'x'.repeat(101)],
    ['una password con un carattere di controllo', 'admin_password', 'a&#1;b'],
    ['una password con un carattere di controllo', 'game_password', 'a&#7;b'],
    ['una password troppo lunga', 'game_password', 'x'.repeat(101)],
  ])('%s («%s») rifiuta senza mostrare il valore', (_case, name, value) => {
    const html = identity(name, value);
    expect(html).not.toBe(STOPPED);
    const error = expectError(html, 'UNEXPECTED_FORM');
    expect(error.message).toContain(name);
    if (value.length > 3) expect(error.message).not.toContain(value);
  });

  it.each(['game_name', 'admin_password', 'game_password'])(
    '«%s» disattivato o di un tipo diverso rifiuta',
    (name) => {
      const disabled = STOPPED.replace(`name="${name}"`, `name="${name}" disabled`);
      expect(disabled).not.toBe(STOPPED);
      expectError(disabled, 'UNEXPECTED_FORM');
      const checkbox = STOPPED.replace(
        new RegExp(`<input type="text" name="${name}"`),
        `<input type="checkbox" name="${name}"`,
      );
      expect(checkbox).not.toBe(STOPPED);
      expectError(checkbox, 'UNEXPECTED_FORM');
    },
  );

  it('non scambia il campo della password della partita con la pagina di accesso', () => {
    // La pagina di accesso ha `name="password"`; qui i nomi sono `admin_password` e `game_password`
    expect(parseHomePage(STOPPED).kind).toBe('STOPPED');
  });
});

// La pagina vera a partita ferma (11/12), con nome e password sostituiti da valori finti. Sta in `samples/`,
// fuori da git (P-06): senza quella cartella, per esempio in CI, il test si salta.
describe.skipIf(!existsSync(join(samples, 'index-home-ferma-redatto.html')))(
  'parseHomePage: pagina vera a partita ferma (serve samples/)',
  () => {
    const real = (): string => readFileSync(join(samples, 'index-home-ferma-redatto.html'), 'utf8');

    it('è riconosciuta come ferma e dà i campi del browser: slot 3 pieno, senza mappa né soldi', () => {
      const page = parseHomePage(real());
      expect(page.kind).toBe('STOPPED');
      if (page.kind !== 'STOPPED') return;
      expect(page.fields.map(([name]) => name)).toEqual([
        'game_name',
        'admin_password',
        'game_password',
        'savegame',
        'mp_language',
        'auto_save_interval',
        'stats_interval',
        'pause_game_if_empty',
      ]);
      expect(Object.fromEntries(page.fields)).toMatchObject({
        savegame: '3',
        mp_language: 'it',
        auto_save_interval: '20',
        stats_interval: '60',
        pause_game_if_empty: '2',
      });
      expect(page.summary.isNewGame).toBe(false);
    });

    it('si legge anche solo con i primi 256 KB, quanti ne legge il sito', () => {
      expect(parseHomePage(real().slice(0, 256 * 1024)).kind).toBe('STOPPED');
    });
  },
);

describe('isEmptySavegameLabel', () => {
  it.each([
    ['SAVEGAME 3 - Empty', true],
    ['SPIELSTAND 12 - Leer', true],
    ['SAUVEGARDE 4 - Vide', true],
    ['SAVEGAME 1 - Map: Illschwang, Money: 1450000 $', false],
    ['', false],
  ])('«%s» → %s', (label, expected) => {
    expect(isEmptySavegameLabel(label)).toBe(expected);
  });
});
