// Comandi di scrittura sull'interfaccia web GIANTS (T-49, T-50, T-51, T-53; R-44, R-45, R-46, P-03, P-04, P-12;
// D-108, D-109, D-112, D-128; 02-design.md §6.5). È l'unico modulo che scrive sul server di gioco; la lettura sta in giants-web.ts.
// Riusa il login di giants-web.ts (D-78): ogni comando riceve la sessione già aperta.
// Solo le richieste di `COMMANDS` possono partire e ognuna passa da `assertAllowedCommand` prima di
// aprire la connessione: non esiste una funzione generica «invia richiesta» (P-12). Qui non ci sono né
// il pulsante «Save» del form di configurazione né l'eliminazione dei log: P-12 li vieta, e un test lo verifica.
// Gli errori si scrivono da zero: mai indirizzo, utente, password, cookie, né il messaggio o la `cause`
// dell'errore di fetch, che possono contenerli (P-04). Questo modulo non scrive log.
// Nessun tentativo automatico: se una richiesta fallisce, l'errore sale a chi chiama (D-112).

import {
  NEW_GAME_FIELDS,
  START_FIELD_NAMES,
  START_FIELD_PATTERNS,
  type StartFields,
} from '../../core/giants/parse-home-page';
import { MAX_MODS_PER_ACTION, MOD_FILE_PATTERN } from '../../shared/commands';
import type { Config } from '../config';
import { formFetch, formUpload } from './form-fetch';
import {
  GIANTS_TIMEOUT_MS,
  sessionCookieHeader,
  type GiantsDeps,
  type GiantsSession,
  type OutgoingRequest,
} from './giants-web';

// Codici di Node come ECONNREFUSED o UND_ERR_SOCKET: costanti, quindi sicuri da mostrare
const SAFE_CODE = /^[A-Z][A-Z0-9_]{1,40}$/;

/**
 * Quanto della risposta si legge per riconoscere la pagina di accesso. La pagina di accesso è piccola;
 * la pagina della partita pesa oltre 2 MB (elenco delle mod) e non serve leggerla tutta.
 */
const LOGIN_SCAN_BYTES = 64 * 1024;
// Come in parse-log-page.ts (V-11, D-80): la pagina di accesso reale si riconosce dal campo password
const LOGIN_FORM = /<input\b[^>]*\b(?:type\s*=\s*["']?password\b|name\s*=\s*["']?password\b)/i;

// --- Lista chiusa (§6.5, P-12) ----------------------------------------------------------------

export type ControlCommand =
  | 'stopServer'
  | 'restartServer'
  | 'startServer'
  | 'activateMods'
  | 'deactivateMods'
  | 'deleteActiveMod'
  | 'deleteInactiveMod'
  | 'uploadMod';

/**
 * Cosa ha risposto GIANTS al comando, solo per il log e per la verifica (D-117). Lo stato (303 a qualunque
 * `POST`, eseguito o no: log Webserver dell'11/12) non dice se il comando è stato eseguito.
 */
export interface CommandReceipt {
  readonly status: number;
  /** Solo il percorso del rimando sullo stesso host (mai indirizzo né parametri), se ha una forma nota. */
  readonly redirectPath: string | null;
  /**
   * Il numero del parametro `x-status` del rimando (Chrome ottiene `x-status=-2` quando GIANTS esegue Stop),
   * se il rimando ce l'ha e ha la forma di un numero; `null` altrimenti (D-118).
   */
  readonly xStatus: string | null;
}

// Un percorso innocuo da scrivere in un log: lettere, cifre e pochi segni
const SAFE_PATH = /^\/[A-Za-z0-9._/-]{0,64}$/;
// Il solo parametro del rimando che si scrive in un log: un numero corto, con il segno
const SAFE_X_STATUS = /^-?\d{1,4}$/;

interface CommandTemplate {
  readonly method: 'POST';
  readonly path: string;
  /** Parametri dell'indirizzo con nome e valore fissi. */
  readonly query: Readonly<Record<string, string>>;
  /**
   * Campi del corpo con nome e valore fissi: gli stessi che manda il pulsante della pagina GIANTS. Per Elimina
   * non ce ne sono: il pulsante ha il nome fisso e come valore il file (`deleteactive=<file>`).
   */
  readonly fields: Readonly<Record<string, string>>;
}

const COMMAND_NAMES: readonly ControlCommand[] = [
  'stopServer',
  'restartServer',
  'startServer',
  'activateMods',
  'deactivateMods',
  'deleteActiveMod',
  'deleteInactiveMod',
  'uploadMod',
];

/**
 * Le sole richieste di scrittura. Corpi e indirizzo copiano il form «configuration» della pagina: a partita
 * in corso ha solo i pulsanti Stop e Restart; a partita ferma ha Start e i campi delle impostazioni
 * (campioni del 2026-12-04 e 05). Per `startServer` `fields` è la parte fissa (il pulsante): gli altri campi
 * li legge dalla pagina `parseHomePage` e li controlla `isAllowedStartBody`.
 */
const COMMANDS: Readonly<Record<ControlCommand, CommandTemplate>> = {
  stopServer: {
    method: 'POST',
    path: '/index.html',
    query: { lang: 'en' },
    fields: { stop_server: 'Stop' },
  },
  restartServer: {
    method: 'POST',
    path: '/index.html',
    query: { lang: 'en' },
    fields: { restart_server: 'Restart' },
  },
  startServer: {
    method: 'POST',
    path: '/index.html',
    query: { lang: 'en' },
    fields: { start_server: 'Start' },
  },
  // Mod (T-51, R-45): i form `ActiveMods` e `InactiveMods` della pagina iniziale, e il form della pagina Mod
  activateMods: {
    method: 'POST',
    path: '/index.html',
    query: { lang: 'en' },
    fields: { activate_mods: 'Activate' },
  },
  deactivateMods: {
    method: 'POST',
    path: '/index.html',
    query: { lang: 'en' },
    fields: { deactivate_mods: 'Deactivate' },
  },
  deleteActiveMod: { method: 'POST', path: '/mods.html', query: { lang: 'en' }, fields: {} },
  deleteInactiveMod: { method: 'POST', path: '/mods.html', query: { lang: 'en' }, fields: {} },
  // Upload di una mod (T-53, R-46): il form `modUpload` della pagina Mod, `multipart/form-data` con il campo
  // `file` e il pulsante. Il corpo non è un form a campi: lo controlla `assertAllowedUpload`
  uploadMod: {
    method: 'POST',
    path: '/mods.html',
    query: { lang: 'en' },
    fields: { file_upload: 'Upload' },
  },
};

/** Il nome del campo del file nel form `modUpload` di GIANTS. */
const UPLOAD_FILE_FIELD = 'file';
/** Il limite della pagina GIANTS (3,5 GB, controllato anche dal suo JavaScript): oltre non si prova nemmeno. */
export const GIANTS_UPLOAD_MAX_BYTES = 3_758_096_384;

// Nome del campo che segna una mod: una casella per file (`modactivate_<file>=on`, come la manda Chrome per una
// casella senza `value`); per Elimina il pulsante `deleteactive|deleteinactive` ha il file come valore
const MOD_FIELD_PREFIX: Readonly<Record<'activateMods' | 'deactivateMods', string>> = {
  activateMods: 'modactivate_',
  deactivateMods: 'moddeactivate_',
};
const DELETE_FIELD: Readonly<Record<'deleteActiveMod' | 'deleteInactiveMod', string>> = {
  deleteActiveMod: 'deleteactive',
  deleteInactiveMod: 'deleteinactive',
};

// I campi che partono sempre con Avvia: tutti tranne la partita nuova e la casella del crossplay (una
// casella non segnata non parte, come in un browser)
const ALWAYS_SENT: readonly string[] = START_FIELD_NAMES.filter(
  (name) => !(NEW_GAME_FIELDS as readonly string[]).includes(name) && name !== 'crossplay_allowed',
);

/**
 * Il corpo di Avvia è ammesso solo se ha `start_server=Start` e, per il resto, soltanto i campi del form
 * di avvio che il sito conosce, ciascuno una volta, con un valore della forma attesa: i campi che partono
 * sempre ci sono tutti, e i quattro della partita nuova ci sono tutti o nessuno. Altro (per esempio
 * il pulsante Save, `stop_server` o un campo sconosciuto) lo rifiuta (P-12).
 */
function isAllowedStartBody(body: URLSearchParams): boolean {
  const entries = [...body];
  const names = entries.map(([name]) => name);
  if (new Set(names).size !== names.length) return false;
  const fixed = COMMANDS.startServer.fields;
  const known: readonly string[] = START_FIELD_NAMES;
  const valid = entries.every(([name, value]) => {
    if (Object.hasOwn(fixed, name)) return fixed[name] === value;
    const pattern = known.includes(name)
      ? START_FIELD_PATTERNS[name as (typeof START_FIELD_NAMES)[number]]
      : undefined;
    return pattern?.test(value) === true;
  });
  if (!valid || !names.includes('start_server')) return false;
  if (!ALWAYS_SENT.every((name) => names.includes(name))) return false;
  const newGame = NEW_GAME_FIELDS.filter((name) => names.includes(name)).length;
  return newGame === 0 || newGame === NEW_GAME_FIELDS.length;
}

/**
 * Il corpo di Attiva e Disattiva: il pulsante fisso e da 1 a `MAX_MODS_PER_ACTION` caselle, ciascuna per un
 * file diverso con un nome valido (`MOD_FILE_PATTERN`) e il valore `on`. Altro lo rifiuta (P-12).
 */
function isAllowedModsBody(
  name: 'activateMods' | 'deactivateMods',
  body: URLSearchParams,
): boolean {
  const prefix = MOD_FIELD_PREFIX[name];
  const fixed = COMMANDS[name].fields;
  const files: string[] = [];
  let buttons = 0;
  for (const [field, value] of body) {
    if (Object.hasOwn(fixed, field)) {
      if (fixed[field] !== value) return false;
      buttons += 1;
    } else if (field.startsWith(prefix) && value === 'on') {
      files.push(field.slice(prefix.length));
    } else {
      return false;
    }
  }
  return (
    buttons === Object.keys(fixed).length &&
    files.length >= 1 &&
    files.length <= MAX_MODS_PER_ACTION &&
    new Set(files).size === files.length &&
    files.every((file) => MOD_FILE_PATTERN.test(file))
  );
}

/** Il corpo di Elimina: un solo campo, il pulsante `deleteactive` o `deleteinactive` con il file come valore. */
function isAllowedDeleteBody(
  name: 'deleteActiveMod' | 'deleteInactiveMod',
  body: URLSearchParams,
): boolean {
  const entries = [...body];
  const [entry] = entries;
  return (
    entries.length === 1 &&
    entry !== undefined &&
    entry[0] === DELETE_FIELD[name] &&
    MOD_FILE_PATTERN.test(entry[1])
  );
}

// Il corpo di Avvia e quelli delle mod variano: li controllano funzioni apposta; gli altri hanno corpo fisso
function bodyMatches(name: ControlCommand, body: URLSearchParams): boolean {
  switch (name) {
    case 'startServer':
      return isAllowedStartBody(body);
    case 'activateMods':
    case 'deactivateMods':
      return isAllowedModsBody(name, body);
    case 'deleteActiveMod':
    case 'deleteInactiveMod':
      return isAllowedDeleteBody(name, body);
    case 'stopServer':
    case 'restartServer':
      return sameEntries(body, COMMANDS[name].fields);
    case 'uploadMod':
      // Un corpo a campi non è mai un upload: il corpo di un upload non passa da qui
      return false;
  }
}

/**
 * Controlla che una richiesta sia esattamente una della lista chiusa: stessa origine di GIANTS_BASE_URL,
 * stesso metodo e percorso, parametri dell'indirizzo e campi del corpo identici, e nient'altro. Funzione
 * pura, non invia nulla; altrimenti lancia `FORBIDDEN_REQUEST`.
 */
export function assertAllowedCommand(
  request: OutgoingRequest,
  giantsBaseUrl: string,
): ControlCommand {
  const { url } = request;
  if (url.origin !== new URL(giantsBaseUrl).origin) forbid('origine diversa da GIANTS_BASE_URL');
  if (url.username !== '' || url.password !== '' || url.hash !== '') {
    forbid("credenziali o frammento nell'indirizzo");
  }
  // I comandi hanno lo stesso metodo e percorso: li distingue il corpo
  const candidates = COMMAND_NAMES.filter(
    (candidate) =>
      COMMANDS[candidate].method === request.method && COMMANDS[candidate].path === url.pathname,
  );
  if (candidates.length === 0) forbid('metodo o percorso fuori dalla lista');
  const { body } = request;
  const name = candidates.find(
    (candidate) =>
      sameEntries(url.searchParams, COMMANDS[candidate].query) &&
      body !== null &&
      bodyMatches(candidate, body),
  );
  if (name === undefined) forbid("parametri dell'indirizzo o campi del corpo diversi");
  return name;
}

/** Una richiesta di upload da controllare: il corpo è il file a flusso, quindi si controllano nome e peso. */
export interface UploadRequest {
  readonly method: string;
  readonly url: URL;
  readonly fileName: string;
  readonly size: number;
}

/**
 * Controlla che un upload sia esattamente quello della lista chiusa (R-46, D-128): `POST /mods.html?lang=en`
 * verso l'origine di GIANTS_BASE_URL, senza credenziali né frammento, un file `.zip` con un nome ammesso
 * (`MOD_FILE_PATTERN`) e un peso intero tra 1 byte e il limite della pagina GIANTS. Funzione pura, non
 * invia nulla; altrimenti lancia `FORBIDDEN_REQUEST`.
 */
export function assertAllowedUpload(request: UploadRequest, giantsBaseUrl: string): 'uploadMod' {
  const { url } = request;
  if (url.origin !== new URL(giantsBaseUrl).origin) forbid('origine diversa da GIANTS_BASE_URL');
  if (url.username !== '' || url.password !== '' || url.hash !== '') {
    forbid("credenziali o frammento nell'indirizzo");
  }
  const template = COMMANDS.uploadMod;
  if (request.method !== template.method || url.pathname !== template.path) {
    forbid('metodo o percorso fuori dalla lista');
  }
  if (!sameEntries(url.searchParams, template.query)) forbid("parametri dell'indirizzo diversi");
  if (!MOD_FILE_PATTERN.test(request.fileName)) forbid('nome del file non ammesso');
  if (
    !Number.isSafeInteger(request.size) ||
    request.size < 1 ||
    request.size > GIANTS_UPLOAD_MAX_BYTES
  ) {
    forbid('peso del file non ammesso');
  }
  return 'uploadMod';
}

function forbid(detail: string): never {
  throw new GiantsControlError('FORBIDDEN_REQUEST', { detail });
}

// Ogni coppia attesa una volta sola, con il suo valore; nessun'altra
function sameEntries(params: URLSearchParams, expected: Readonly<Record<string, string>>): boolean {
  const entries = [...params];
  const names = new Set(entries.map(([name]) => name));
  return (
    entries.length === Object.keys(expected).length &&
    names.size === entries.length &&
    entries.every(([name, value]) => Object.hasOwn(expected, name) && expected[name] === value)
  );
}

// --- Errori -----------------------------------------------------------------------------------

export type GiantsControlErrorReason =
  /** Richiesta fuori dalla lista chiusa: non è partita. */
  | 'FORBIDDEN_REQUEST'
  /** Nessuna risposta in tempo: il comando potrebbe essere partito lo stesso. */
  | 'TIMEOUT'
  | 'NETWORK'
  | 'HTTP_STATUS'
  /** Il server ha chiesto un reindirizzamento verso un altro host: non si segue mai (D-76). */
  | 'REDIRECT'
  /** Stato 401 o 403, oppure la pagina di accesso al posto della risposta: sessione rifiutata. */
  | 'LOGIN_FAILED';

interface GiantsControlErrorDetails {
  command?: ControlCommand;
  status?: number;
  code?: string | null;
  /** Solo testi fissi di questo modulo, mai dati ricevuti. */
  detail?: string;
}

const COMMAND_LABELS: Readonly<Record<ControlCommand, string>> = {
  stopServer: 'ferma la partita',
  restartServer: 'riavvia la partita',
  startServer: 'avvia la partita',
  activateMods: 'attiva le mod',
  deactivateMods: 'disattiva le mod',
  deleteActiveMod: 'elimina una mod attiva',
  deleteInactiveMod: 'elimina una mod non attiva',
  uploadMod: 'carica una mod',
};

/** Errore tipizzato dei comandi: l'endpoint lo traduce in GIANTS_LOGIN_FAILED, TIMEOUT o COMMAND_FAILED. */
export class GiantsControlError extends Error {
  readonly reason: GiantsControlErrorReason;
  /** Comando della lista che ha dato l'errore; `null` se non era ammesso. */
  readonly command: ControlCommand | null;
  readonly status: number | null;
  /** Codice dell'errore di rete (es. ECONNREFUSED), solo per NETWORK e se riconosciuto. */
  readonly code: string | null;

  constructor(reason: GiantsControlErrorReason, details: GiantsControlErrorDetails = {}) {
    const command = details.command ?? null;
    const status = details.status ?? null;
    const code = details.code ?? null;
    const where = command === null ? '' : ` (${COMMAND_LABELS[command]})`;
    super(`${errorText(reason, status, code, details.detail)}${where}`);
    this.name = 'GiantsControlError';
    this.reason = reason;
    this.command = command;
    this.status = status;
    this.code = code;
  }
}

function errorText(
  reason: GiantsControlErrorReason,
  status: number | null,
  code: string | null,
  detail = '',
): string {
  switch (reason) {
    case 'FORBIDDEN_REQUEST':
      return `Comando all'interfaccia GIANTS non ammesso e non inviato: ${detail}`;
    case 'TIMEOUT':
      return 'Interfaccia GIANTS: nessuna risposta al comando entro il tempo massimo';
    case 'NETWORK':
      return `Interfaccia GIANTS non raggiungibile: errore di rete${code === null ? '' : ` (${code})`}`;
    case 'HTTP_STATUS':
      return `L'interfaccia GIANTS ha risposto al comando con lo stato HTTP ${String(status)}`;
    case 'REDIRECT':
      return `L'interfaccia GIANTS ha risposto al comando con un reindirizzamento verso un altro indirizzo (stato HTTP ${String(status)}), non seguito`;
    case 'LOGIN_FAILED':
      return `Comando rifiutato dall'interfaccia GIANTS: sessione non valida${status === null ? '' : ` (stato HTTP ${String(status)})`}`;
  }
}

// --- Comandi ----------------------------------------------------------------------------------

/** Ferma la partita (R-44, D-108). Con la sessione di `login`; non si riprova mai da soli. */
export function stopServer(
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  deps: GiantsDeps = {},
): Promise<CommandReceipt> {
  return send('stopServer', config, session, deps);
}

/** Riavvia la partita (R-44, D-108). Con la sessione di `login`; non si riprova mai da soli. */
export function restartServer(
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  deps: GiantsDeps = {},
): Promise<CommandReceipt> {
  return send('restartServer', config, session, deps);
}

/**
 * Avvia la partita (R-44, D-108, T-50). `fields` sono i campi che la pagina GIANTS ha nel form di avvio,
 * letti da `homePage` e rimandati invariati; si aggiunge il pulsante Start. Se i campi non sono quelli
 * attesi la richiesta non parte (`FORBIDDEN_REQUEST`). Non si riprova mai da soli.
 */
export function startServer(
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  fields: StartFields,
  deps: GiantsDeps = {},
): Promise<CommandReceipt> {
  const body = new URLSearchParams();
  for (const [name, value] of fields) body.append(name, value);
  for (const [name, value] of Object.entries(COMMANDS.startServer.fields)) body.append(name, value);
  return send('startServer', config, session, deps, body);
}

/** Il timeout dei comandi sulle mod: più largo degli altri, perché eliminare un file può richiedere più tempo (V-19). */
export const MOD_COMMAND_TIMEOUT_MS = 15_000;

/**
 * Attiva da 1 a 5 mod (R-45, D-109, T-51): il form `InactiveMods` della pagina iniziale con le caselle segnate.
 * `files` sono nomi di file `.zip` (`MOD_FILE_PATTERN`): se non lo sono la richiesta non parte (`FORBIDDEN_REQUEST`).
 * Non si riprova mai da soli; l'esito lo dice la pagina Mod riletta da chi chiama (D-117).
 */
export function activateMods(
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  files: readonly string[],
  deps: GiantsDeps = {},
): Promise<CommandReceipt> {
  return sendMods('activateMods', config, session, files, deps);
}

/** Disattiva da 1 a 5 mod (R-45, D-109, T-51): il form `ActiveMods` della pagina iniziale. Vedi `activateMods`. */
export function deactivateMods(
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  files: readonly string[],
  deps: GiantsDeps = {},
): Promise<CommandReceipt> {
  return sendMods('deactivateMods', config, session, files, deps);
}

function sendMods(
  name: 'activateMods' | 'deactivateMods',
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  files: readonly string[],
  deps: GiantsDeps,
): Promise<CommandReceipt> {
  const body = new URLSearchParams();
  for (const file of files) body.append(`${MOD_FIELD_PREFIX[name]}${file}`, 'on');
  for (const [field, value] of Object.entries(COMMANDS[name].fields)) body.append(field, value);
  return send(name, config, session, withModTimeout(deps), body);
}

/**
 * Elimina un file di mod dal server (R-45, D-109, T-51): il pulsante del form della pagina Mod, `deleteactive`
 * se la mod è attiva e `deleteinactive` se no. Una mod alla volta. Irreversibile: il file sparisce dal server.
 */
export function deleteMod(
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  file: string,
  active: boolean,
  deps: GiantsDeps = {},
): Promise<CommandReceipt> {
  const name = active ? 'deleteActiveMod' : 'deleteInactiveMod';
  const body = new URLSearchParams([[DELETE_FIELD[name], file]]);
  return send(name, config, session, withModTimeout(deps), body);
}

/**
 * Il tempo massimo di un upload: 260 s (D-128). La funzione Vercel dura al massimo 300 s e il resto serve a
 * rileggere la pagina Mod e a cancellare il Blob.
 */
export const MOD_UPLOAD_TIMEOUT_MS = 260_000;

/** Lo zip da caricare: nome, peso esatto e contenuto a flusso (dal Blob privato). */
export interface ModUpload {
  readonly fileName: string;
  readonly size: number;
  readonly content: AsyncIterable<Uint8Array>;
}

/** Dipendenze sostituibili nei test dell'upload. */
export interface UploadDeps {
  upload?: typeof formUpload;
  timeoutMs?: number;
}

/**
 * Carica uno zip nella cartella delle mod del server (R-46, D-128, T-53): il form `modUpload` della pagina
 * Mod, un file per volta, con la sessione di `login`. Il contenuto passa a flusso, mai in memoria tutto
 * insieme. Nome e peso li controlla `assertAllowedUpload` prima di aprire la connessione. Non si riprova mai
 * da soli: lo stato HTTP non dice se GIANTS ha preso il file (risponde 303 a ogni POST, D-117), lo dice la
 * pagina Mod riletta da chi chiama.
 */
export async function uploadMod(
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  file: ModUpload,
  deps: UploadDeps = {},
): Promise<CommandReceipt> {
  const template = COMMANDS.uploadMod;
  const url = new URL(template.path, config.giantsBaseUrl);
  for (const [key, value] of Object.entries(template.query)) url.searchParams.append(key, value);
  assertAllowedUpload(
    { method: template.method, url, fileName: file.fileName, size: file.size },
    config.giantsBaseUrl,
  );

  const doUpload = deps.upload ?? formUpload;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? MOD_UPLOAD_TIMEOUT_MS);
  try {
    // Gli header sono quelli di un form premuto in Chrome; `Content-Type` multipart lo scrive `formUpload`
    const response = await doUpload(url, {
      headers: formHeaders(url, sessionCookieHeader(session)),
      file: {
        field: UPLOAD_FILE_FIELD,
        fileName: file.fileName,
        contentType: 'application/zip',
        size: file.size,
        content: file.content,
      },
      fields: Object.entries(template.fields),
      signal: controller.signal,
    });
    return await checkResponse(response, 'uploadMod', url);
  } catch (error) {
    const failure = toControlError(error, controller.signal, 'uploadMod');
    // Si ferma anche la lettura del file: chi chiama ha già l'errore
    controller.abort();
    throw failure;
  } finally {
    clearTimeout(timer);
  }
}

// Se chi chiama non ha scelto un tempo (i test lo scelgono) vale quello dei comandi sulle mod
function withModTimeout(deps: GiantsDeps): GiantsDeps {
  return { ...deps, timeoutMs: deps.timeoutMs ?? MOD_COMMAND_TIMEOUT_MS };
}

/**
 * Invia un comando della lista chiusa e ne legge l'esito, tutto entro il timeout. `assertAllowedCommand`
 * viene prima di `fetch`: una richiesta non ammessa non parte mai.
 */
async function send(
  name: ControlCommand,
  config: Pick<Config, 'giantsBaseUrl'>,
  session: GiantsSession,
  deps: GiantsDeps,
  body: URLSearchParams = new URLSearchParams(COMMANDS[name].fields),
): Promise<CommandReceipt> {
  const template = COMMANDS[name];
  const url = new URL(template.path, config.giantsBaseUrl);
  for (const [key, value] of Object.entries(template.query)) url.searchParams.append(key, value);
  const request: OutgoingRequest = {
    method: template.method,
    url,
    body,
  };
  assertAllowedCommand(request, config.giantsBaseUrl);

  // I comandi partono con `formFetch`, che scrive gli header come Chrome (D-118); i test passano il loro fetch
  const doFetch = deps.fetch ?? formFetch;
  // AbortController + setTimeout, come in giants-web.ts: il timeout vale anche per la lettura della risposta
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? GIANTS_TIMEOUT_MS);
  try {
    const headers = formHeaders(request.url, sessionCookieHeader(session));
    // `manual`: nessun reindirizzamento si segue, nemmeno sullo stesso host (D-76)
    const response = await doFetch(request.url, {
      method: request.method,
      headers,
      body: request.body,
      redirect: 'manual',
      signal: controller.signal,
    });
    return await checkResponse(response, name, request.url);
  } catch (error) {
    throw toControlError(error, controller.signal, name);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Gli header di un `POST` di un form premuto in Chrome (cattura DevTools dell'11/12): `Content-Type` senza
 * `;charset=UTF-8` (quello di `fetch`), `Origin` e `Referer` della pagina del form, `User-Agent`, `Accept`.
 * Nomi in maiuscole e ordine di Chrome li mette `formFetch`: il webserver di GIANTS non riconosce
 * `content-length` in minuscolo e ignora il corpo (D-118). Indirizzo e corpo restano quelli della lista chiusa
 * (P-12): qui cambiano solo gli header.
 */
function formHeaders(url: URL, cookieHeader: string | null): Headers {
  const headers = new Headers();
  headers.set('Content-Type', 'application/x-www-form-urlencoded');
  headers.set('Origin', url.origin);
  headers.set('Referer', url.href);
  headers.set('Accept', 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8');
  headers.set('Accept-Language', 'en');
  headers.set('Cache-Control', 'max-age=0');
  headers.set('Upgrade-Insecure-Requests', '1');
  // Il log di GIANTS mostra il User-Agent dei browser e niente per il sito: ne diamo uno che dice chi siamo
  // e ha il token che hanno tutti i browser
  headers.set('User-Agent', 'Mozilla/5.0 (compatible; FS25-Monitor)');
  if (cookieHeader !== null) headers.set('Cookie', cookieHeader);
  return headers;
}

/**
 * Esito di un comando: 2xx o reindirizzamento sullo stesso host (si legge solo lo stato, la destinazione
 * non si chiede mai) valgono «inviato», cioè GIANTS ha risposto: non che abbia eseguito il comando. Lo stato
 * vero lo dà la pagina GIANTS riletta dopo (D-117) e poi il feed (R-44). Una pagina di accesso al posto
 * della risposta vuol dire sessione non valida.
 */
async function checkResponse(
  response: Response,
  name: ControlCommand,
  url: URL,
): Promise<CommandReceipt> {
  const { status } = response;
  if (status === 401 || status === 403) {
    await discardBody(response);
    throw new GiantsControlError('LOGIN_FAILED', { command: name, status });
  }
  if (response.type === 'opaqueredirect' || (status >= 300 && status < 400)) {
    await discardBody(response);
    const location = response.headers.get('Location');
    if (response.type === 'opaqueredirect' || pointsElsewhere(location, url)) {
      throw new GiantsControlError('REDIRECT', { command: name, status });
    }
    return { status, redirectPath: safePathOf(location, url), xStatus: xStatusOf(location, url) };
  }
  if (!response.ok) {
    await discardBody(response);
    throw new GiantsControlError('HTTP_STATUS', { command: name, status });
  }
  if (LOGIN_FORM.test(await readPrefix(response, LOGIN_SCAN_BYTES))) {
    throw new GiantsControlError('LOGIN_FAILED', { command: name });
  }
  return { status, redirectPath: null, xStatus: null };
}

// Il solo percorso del rimando, e solo se ha una forma innocua: niente parametri, indirizzo né frammento
function safePathOf(location: string | null, url: URL): string | null {
  if (location === null) return null;
  try {
    const { pathname } = new URL(location, url);
    return SAFE_PATH.test(pathname) ? pathname : null;
  } catch {
    return null;
  }
}

// Il valore di `x-status` nel rimando, solo se è un numero corto (il resto dell'indirizzo non si legge mai)
function xStatusOf(location: string | null, url: URL): string | null {
  if (location === null) return null;
  try {
    const value = new URL(location, url).searchParams.get('x-status');
    return value !== null && SAFE_X_STATUS.test(value) ? value : null;
  } catch {
    return null;
  }
}

// Una destinazione illeggibile conta come un altro host
function pointsElsewhere(location: string | null, url: URL): boolean {
  if (location === null) return false;
  try {
    return new URL(location, url).origin !== url.origin;
  } catch {
    return true;
  }
}

/** Legge solo i primi `limit` byte e chiude la connessione: il resto della pagina non serve. */
async function readPrefix(response: Response, limit: number): Promise<string> {
  if (response.body === null) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (bytes < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    bytes += value.byteLength;
  }
  await reader.cancel().catch(() => undefined);
  const joined = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(joined);
}

// Il corpo non letto va chiuso, altrimenti la connessione resta occupata fino al timeout
async function discardBody(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => undefined);
}

function toControlError(
  error: unknown,
  signal: AbortSignal,
  name: ControlCommand,
): GiantsControlError {
  if (error instanceof GiantsControlError) return error;
  // Qualunque errore dopo lo scadere del timeout è un timeout, anche se arriva dalla lettura della risposta
  if (signal.aborted) return new GiantsControlError('TIMEOUT', { command: name });
  return new GiantsControlError('NETWORK', { command: name, code: networkCode(error) });
}

// fetch di Node mette il codice in `cause.code`; si tiene solo se ha la forma di un codice
function networkCode(error: unknown): string | null {
  const cause = error instanceof Error ? error.cause : undefined;
  const code: unknown =
    typeof cause === 'object' && cause !== null && 'code' in cause ? cause.code : undefined;
  return typeof code === 'string' && SAFE_CODE.test(code) ? code : null;
}
