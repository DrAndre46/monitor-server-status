// Pagina iniziale dell'interfaccia GIANTS (`index.html?lang=en`): dice se la partita è in corso o ferma e,
// a partita ferma, quali campi manderebbe il pulsante «Start» del form di configurazione (T-50; R-44,
// V-14; 02-design.md §6.4, §6.5). Solo logica pura, senza I/O: riceve l'HTML già letto.
// Si comporta come un browser: valgono i valori scelti nella pagina e un campo disattivato non parte. La
// pagina disattiva da sola mappa, soldi, prestito e difficoltà quando lo slot scelto non è vuoto (script
// `checkSavegame`): qui si fa lo stesso. Un campo che non è nella lista chiusa, o un valore fuori forma,
// fa rifiutare tutto: meglio non avviare che avviare con impostazioni sbagliate (P-12, P-09).

/**
 * I campi del form di avvio che il sito conosce (§6.5). Verificati sulla pagina vera a partita ferma l'11/12
 * (V-14, D-116): oltre ai dieci dei campioni a partita in corso ci sono nome della partita e le due password,
 * tre campi di testo con il valore già scritto, che si rimandano com'erano.
 */
export const START_FIELD_NAMES = [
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
  'crossplay_allowed',
] as const;

export type StartFieldName = (typeof START_FIELD_NAMES)[number];

/** Coppie nome-valore da mandare, nell'ordine del form; `start_server` lo aggiunge `giants-control.ts`. */
export type StartFields = readonly (readonly [StartFieldName, string])[];

/** La pagina li disattiva se lo slot scelto non è vuoto: contano solo per una partita nuova. */
export const NEW_GAME_FIELDS: readonly StartFieldName[] = [
  'map_start',
  'initialMoney',
  'initialLoan',
  'economicDifficulty',
];

// Testo libero (nome e password della partita): qualunque carattere stampabile, senza caratteri di controllo
const FREE_TEXT = /^[^\p{Cc}]{0,100}$/u;

/** Forma ammessa di ogni valore: il controllo che rifiuta tutto il resto, anche se la pagina lo mandasse. */
export const START_FIELD_PATTERNS: Readonly<Record<StartFieldName, RegExp>> = {
  game_name: /^[^\p{Cc}]{1,100}$/u,
  admin_password: FREE_TEXT,
  game_password: FREE_TEXT,
  savegame: /^\d{1,3}$/,
  map_start: /^[A-Za-z0-9_.-]{1,120}$/,
  initialMoney: /^\d{1,10}$/,
  initialLoan: /^\d{1,10}$/,
  economicDifficulty: /^\d{1,2}$/,
  mp_language: /^[a-z]{2,3}$/,
  auto_save_interval: /^\d{1,4}$/,
  stats_interval: /^\d{1,4}$/,
  pause_game_if_empty: /^\d{1,2}$/,
  crossplay_allowed: /^[A-Za-z0-9_-]{1,20}$/,
};

// Come lo script della pagina (`isEmptySavegame`): lo slot vuoto si riconosce dal testo dell'opzione
const EMPTY_SAVEGAME = [
  /SAVEGAME \d\d* - Empty/,
  /SPIELSTAND \d\d* - Leer/,
  /SAUVEGARDE \d\d* - Vide/,
];

export function isEmptySavegameLabel(label: string): boolean {
  return EMPTY_SAVEGAME.some((pattern) => pattern.test(label));
}

/** Ciò che serve per mostrare all'utente quali impostazioni partirebbero (2B di D-115), senza i valori sensibili. */
export interface StartSummary {
  readonly slot: number;
  /** Lo slot scelto è vuoto: parte una partita nuova, con mappa, soldi, prestito e difficoltà scelti. */
  readonly isNewGame: boolean;
  /** Testo dell'opzione dello slot, per esempio «SAVEGAME 1 - Map: Illschwang, Money: 1450623 $». */
  readonly savegameLabel: string;
  /** Testo della mappa scelta per una partita nuova. */
  readonly mapLabel: string;
  readonly languageLabel: string;
  readonly autoSaveMinutes: number;
  /** Valore di `pause_game_if_empty`: 1 = No, 2 = Instantly. */
  readonly pauseValue: string;
  readonly crossplay: boolean;
}

export type HomePage =
  /** Il form ha Stop e Restart: la partita è in corso. */
  | { kind: 'RUNNING' }
  /** Il form ha Start: la partita è ferma; `fields` sono i campi da mandare con `start_server`. */
  | { kind: 'STOPPED'; fields: StartFields; summary: StartSummary };

export type HomePageParseErrorReason =
  /** La pagina di accesso al posto della pagina iniziale: sessione non valida. */
  | 'LOGIN_PAGE'
  /** Nessun form con i pulsanti Start, Stop o Restart. */
  | 'NO_CONFIG_FORM'
  /** C'è il form di avvio, ma con campi mancanti, sconosciuti o fuori forma. */
  | 'UNEXPECTED_FORM';

export class HomePageParseError extends Error {
  readonly reason: HomePageParseErrorReason;
  /** Solo testi fissi e nomi di campo ripuliti, mai valori (P-04). Vuoto se non serve. */
  readonly detail: string;

  constructor(reason: HomePageParseErrorReason, detail = '') {
    super(
      `Pagina iniziale GIANTS non riconosciuta (${reason})${detail === '' ? '' : `: ${detail}`}`,
    );
    this.name = 'HomePageParseError';
    this.reason = reason;
    this.detail = detail;
  }
}

// --- Lettura dell'HTML ------------------------------------------------------------------------

// Attributi: virgolette incluse, così un `>` dentro un valore non chiude il tag. Le alternative non si
// sovrappongono (primo carattere diverso), quindi la ricerca resta lineare
const TAG_ATTRIBUTES = '((?:[^>"\']|"[^"]*"|\'[^\']*\')*)';
const FORM = new RegExp(`<form\\b${TAG_ATTRIBUTES}>([\\s\\S]*?)</form\\s*>`, 'gi');
const INPUT = new RegExp(`<input\\b${TAG_ATTRIBUTES}>`, 'gi');
const SELECT = new RegExp(`<select\\b${TAG_ATTRIBUTES}>([\\s\\S]*?)</select\\s*>`, 'gi');
const OPTION = new RegExp(
  `<option\\b${TAG_ATTRIBUTES}>([\\s\\S]*?)(?=</option\\s*>|<option\\b|$)`,
  'gi',
);
const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
// Come in giants-control.ts: il campo password distingue la pagina di accesso
const LOGIN_FORM = /<input\b[^>]*\b(?:type\s*=\s*["']?password\b|name\s*=\s*["']?password\b)/i;

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity.startsWith('#')) {
      const code =
        entity[1]?.toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return ENTITIES[entity.toLowerCase()] ?? whole;
  });
}

function readAttributes(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(ATTRIBUTE)) {
    const name = (match[1] ?? '').toLowerCase();
    // Come nell'HTML, se un attributo è ripetuto vale il primo
    if (!attributes.has(name)) attributes.set(name, decode(match[2] ?? match[3] ?? match[4] ?? ''));
  }
  return attributes;
}

interface Control {
  readonly name: string;
  readonly kind: 'select' | 'text' | 'checkbox' | 'submit' | 'other';
  /** Valore che il browser manderebbe: l'opzione scelta, il testo, il valore della casella. */
  readonly value: string;
  /** Solo per le caselle. */
  readonly checked: boolean;
  /** Solo per i menu: il testo dell'opzione scelta, con gli spazi ridotti a uno. */
  readonly label: string;
  readonly disabled: boolean;
  readonly position: number;
}

function inputKind(type: string): Control['kind'] {
  switch (type.toLowerCase()) {
    case '':
    case 'text':
      return 'text';
    case 'checkbox':
      return 'checkbox';
    case 'submit':
      return 'submit';
    default:
      return 'other';
  }
}

function readInputs(form: string): Control[] {
  const controls: Control[] = [];
  for (const match of form.matchAll(INPUT)) {
    const attributes = readAttributes(match[1] ?? '');
    const name = attributes.get('name');
    if (name === undefined || name === '') continue;
    const kind = inputKind(attributes.get('type') ?? '');
    controls.push({
      name,
      kind,
      value: attributes.get('value') ?? (kind === 'checkbox' ? 'on' : ''),
      checked: attributes.has('checked'),
      label: '',
      disabled: attributes.has('disabled'),
      position: match.index,
    });
  }
  return controls;
}

function readSelects(form: string): Control[] {
  const controls: Control[] = [];
  for (const match of form.matchAll(SELECT)) {
    const attributes = readAttributes(match[1] ?? '');
    const name = attributes.get('name');
    if (name === undefined || name === '') continue;
    const options = [...(match[2] ?? '').matchAll(OPTION)].map((option) => {
      const optionAttributes = readAttributes(option[1] ?? '');
      const label = decode(option[2] ?? '')
        .replace(/\s+/g, ' ')
        .trim();
      return {
        value: optionAttributes.get('value') ?? label,
        label,
        selected: optionAttributes.has('selected'),
      };
    });
    // Un menu a scelta singola: se più opzioni sono segnate vale l'ultima, se nessuna la prima
    const chosen = options.filter((option) => option.selected).pop() ?? options[0];
    controls.push({
      name,
      kind: 'select',
      value: chosen?.value ?? '',
      checked: false,
      label: chosen?.label ?? '',
      disabled: attributes.has('disabled') || chosen === undefined,
      position: match.index,
    });
  }
  return controls;
}

function readControls(form: string): Control[] {
  return [...readInputs(form), ...readSelects(form)].sort((a, b) => a.position - b.position);
}

// --- Pagina ------------------------------------------------------------------------------------

const BUTTONS = ['start_server', 'stop_server', 'restart_server'];

/** Nome di un campo per un messaggio: solo se ha la forma di un nome, altrimenti un segnaposto (P-04). */
function safeName(name: string): string {
  return /^[A-Za-z0-9_.-]{1,40}$/.test(name) ? name : '?';
}

function unexpected(detail: string): never {
  throw new HomePageParseError('UNEXPECTED_FORM', detail);
}

/**
 * Legge la pagina iniziale. A partita in corso restituisce `RUNNING`; a partita ferma `STOPPED` con i
 * campi del form pronti da mandare. Lancia `HomePageParseError` se la pagina non è né l'una né l'altra.
 */
export function parseHomePage(html: string): HomePage {
  for (const form of html.matchAll(FORM)) {
    const controls = readControls(form[2] ?? '');
    const buttons = new Set(
      controls.filter((control) => control.kind === 'submit').map((control) => control.name),
    );
    if (!BUTTONS.some((name) => buttons.has(name))) continue;
    const running = buttons.has('stop_server') || buttons.has('restart_server');
    if (running && buttons.has('start_server')) unexpected('Start e Stop nello stesso form');
    return running ? { kind: 'RUNNING' } : { kind: 'STOPPED', ...startForm(controls) };
  }
  throw new HomePageParseError(LOGIN_FORM.test(html) ? 'LOGIN_PAGE' : 'NO_CONFIG_FORM');
}

const EXPECTED_KIND: Readonly<Record<StartFieldName, Control['kind']>> = {
  game_name: 'text',
  admin_password: 'text',
  game_password: 'text',
  savegame: 'select',
  map_start: 'select',
  initialMoney: 'select',
  initialLoan: 'select',
  economicDifficulty: 'select',
  mp_language: 'select',
  auto_save_interval: 'text',
  stats_interval: 'text',
  pause_game_if_empty: 'select',
  crossplay_allowed: 'checkbox',
};

/** Controlla che nel form ci siano tutti e soli i campi noti, una volta sola e del tipo giusto. */
function expectKnownFields(fieldControls: readonly Control[]): Map<StartFieldName, Control> {
  const known: readonly string[] = START_FIELD_NAMES;
  for (const control of fieldControls) {
    if (!known.includes(control.name)) unexpected(`campo non atteso «${safeName(control.name)}»`);
  }
  const byName = new Map<StartFieldName, Control>();
  for (const name of START_FIELD_NAMES) {
    const found = fieldControls.filter((control) => control.name === name);
    if (found.length !== 1 || found[0] === undefined)
      unexpected(`campo «${name}» mancante o doppio`);
    if (found[0].kind !== EXPECTED_KIND[name]) unexpected(`campo «${name}» di un tipo diverso`);
    byName.set(name, found[0]);
  }
  return byName;
}

/** I campi da mandare, come li manderebbe il browser con la pagina aperta, controllati uno per uno. */
function fieldsToSend(fieldControls: readonly Control[], newGame: boolean): StartFields {
  const fields: [StartFieldName, string][] = [];
  for (const control of fieldControls) {
    const name = START_FIELD_NAMES.find((candidate) => candidate === control.name);
    if (name === undefined) continue;
    // I quattro campi della partita nuova sono spenti su uno slot pieno
    if (NEW_GAME_FIELDS.includes(name) && !newGame) continue;
    if (control.disabled) unexpected(`campo «${name}» disattivato`);
    // Una casella non segnata non parte
    if (control.kind === 'checkbox' && !control.checked) continue;
    if (!START_FIELD_PATTERNS[name].test(control.value))
      unexpected(`valore di «${name}» fuori forma`);
    fields.push([name, control.value]);
  }
  return fields;
}

function startForm(controls: readonly Control[]): { fields: StartFields; summary: StartSummary } {
  // I pulsanti non sono campi: non partono mai da qui (Start lo aggiunge `giants-control.ts`, gli altri mai)
  const fieldControls = controls.filter((control) => control.kind !== 'submit');
  const byName = expectKnownFields(fieldControls);
  const newGame = isEmptySavegameLabel(byName.get('savegame')?.label ?? '');
  const text = (name: StartFieldName): Control | undefined => byName.get(name);
  return {
    fields: fieldsToSend(fieldControls, newGame),
    summary: {
      slot: Number(text('savegame')?.value),
      isNewGame: newGame,
      savegameLabel: text('savegame')?.label ?? '',
      mapLabel: text('map_start')?.label ?? '',
      languageLabel: text('mp_language')?.label ?? '',
      autoSaveMinutes: Number(text('auto_save_interval')?.value),
      pauseValue: text('pause_game_if_empty')?.value ?? '',
      crossplay: text('crossplay_allowed')?.checked ?? false,
    },
  };
}
